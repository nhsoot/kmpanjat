import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type MouseEvent,
  type PointerEvent,
  type ReactNode,
} from 'react';
import { HOLD_ROLE_LABELS } from '../lib/holdRoles.ts';
import {
  clampTransform,
  clientToNormalized,
  computeTouchMetrics,
  detectHorizontalSwipe,
  getHoldSvgMetrics,
  moveNormalizedPoint,
  pickHoldAtPoint,
  shouldLockTouchPan,
  sortIndicesByAreaDesc,
  zoomAroundPoint,
  type CanvasTransform,
  type PickableHoldCandidate,
} from '../lib/canvasMath.ts';
import type { HoldRole } from '../types.ts';

export interface CanvasHoldItem {
  id: number;
  x: number;
  y: number;
  radius: number;
  rx?: number | null;
  ry?: number | null;
  status: 'active' | 'removed';
}

export interface CanvasHoldSelection {
  role: HoldRole;
  step_order?: number | null;
}

export interface StagedHoldItem {
  x: number;
  y: number;
  radius: number;
  rx?: number | null;
  ry?: number | null;
  rejected?: boolean;
}

interface WallCanvasProps {
  imageUrl: string;
  width: number;
  height: number;
  holds: CanvasHoldItem[];
  stagedHolds?: StagedHoldItem[];
  activeStagedIndex?: number | null;
  onActiveStagedMove?: (index: number, coords: { x: number; y: number }) => void;
  selectedHolds?: Map<number, CanvasHoldSelection>;
  dimUnselected?: boolean;
  highlightHoldId?: number | null;
  showLegend?: boolean;
  headerLeft?: ReactNode;
  onHoldClick?: (holdId: number) => void;
  onStagedHoldClick?: (index: number) => void;
  onBackgroundClick?: (coords: { x: number; y: number }) => void;
  onSwipePanel?: (direction: 'prev' | 'next') => void;
  draggableHoldId?: number | null;
  onHoldMove?: (holdId: number, coords: { x: number; y: number }) => void;
  onHoldMoveEnd?: (
    holdId: number,
    coords: { x: number; y: number },
    moved: boolean
  ) => void;
  includeRejectedStagedClicks?: boolean;
}

const ROLE_COLORS: Record<HoldRole, string> = {
  start: '#22c55e',
  hand: '#38bdf8',
  foot: '#facc15',
  top: '#ef4444',
};

const TAP_MAX_MOVE_PX = 8;

function distance(a: { x: number; y: number }, b: { x: number; y: number }): number {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

export function WallCanvas({
  imageUrl,
  width,
  height,
  holds,
  stagedHolds = [],
  activeStagedIndex = null,
  onActiveStagedMove,
  selectedHolds,
  dimUnselected = false,
  highlightHoldId = null,
  showLegend = false,
  headerLeft,
  onHoldClick,
  onStagedHoldClick,
  onBackgroundClick,
  onSwipePanel,
  draggableHoldId = null,
  onHoldMove,
  onHoldMoveEnd,
  includeRejectedStagedClicks = false,
}: WallCanvasProps) {
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const svgRef = useRef<SVGSVGElement | null>(null);

  const [transform, setTransform] = useState<CanvasTransform>({ scale: 1, tx: 0, ty: 0 });

  const pointersRef = useRef<Map<number, { x: number; y: number }>>(new Map());
  const gestureRef = useRef<{
    startSingle: { x: number; y: number } | null;
    lastSingle: { x: number; y: number } | null;
    maxMovePx: number;
    wasMultiTouch: boolean;
    lastPinchDist: number | null;
    lastPinchMid: { x: number; y: number } | null;
  }>({
    startSingle: null,
    lastSingle: null,
    maxMovePx: 0,
    wasMultiTouch: false,
    lastPinchDist: null,
    lastPinchMid: null,
  });
  const suppressNextClickRef = useRef(false);
  const draggingItemRef = useRef<
    | {
        kind: 'staged';
        index: number;
        pointerId: number;
        startClient: { x: number; y: number };
        startCoords: { x: number; y: number };
        lastCoords: { x: number; y: number };
        moved: boolean;
      }
    | {
        kind: 'hold';
        holdId: number;
        pointerId: number;
        startClient: { x: number; y: number };
        startCoords: { x: number; y: number };
        lastCoords: { x: number; y: number };
        moved: boolean;
      }
    | null
  >(null);
  const dragCallbacksRef = useRef({ onActiveStagedMove, onHoldMove, onHoldMoveEnd });
  dragCallbacksRef.current = { onActiveStagedMove, onHoldMove, onHoldMoveEnd };

  const vw = 1000;
  const vh = width > 0 && height > 0 ? Math.round((1000 * height) / width) : 1000;
  const isZoomed = shouldLockTouchPan(transform.scale);
  const swipeStateRef = useRef<{
    onSwipePanel?: (direction: 'prev' | 'next') => void;
    isZoomed: boolean;
  }>({ onSwipePanel, isZoomed });
  swipeStateRef.current = { onSwipePanel, isZoomed };

  useEffect(() => {
    setTransform({ scale: 1, tx: 0, ty: 0 });
  }, [imageUrl]);

  const hasSwipePanel = Boolean(onSwipePanel);
  useEffect(() => {
    if (!hasSwipePanel) return;
    function onKeyDown(e: KeyboardEvent) {
      if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey || e.shiftKey) return;
      if (document.querySelector('.modal-backdrop')) return;
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable)
      ) {
        return;
      }
      if (e.key === 'ArrowLeft') {
        e.preventDefault();
        swipeStateRef.current.onSwipePanel?.('prev');
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        swipeStateRef.current.onSwipePanel?.('next');
      }
    }
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [hasSwipePanel]);

  function zoomBy(factor: number) {
    const wrap = wrapRef.current;
    if (!wrap) return;
    const box = wrap.getBoundingClientRect();
    const cx = box.width / 2;
    const cy = box.height / 2;
    setTransform((prev) => zoomAroundPoint(prev, factor, cx, cy, box.width, box.height));
  }

  function abortDragPreview() {
    const drag = draggingItemRef.current;
    if (drag && drag.moved && drag.kind === 'hold') {
      dragCallbacksRef.current.onHoldMove?.(drag.holdId, drag.startCoords);
    }
    draggingItemRef.current = null;
  }

  function handlePointerDown(e: PointerEvent<HTMLDivElement>) {
    if ((e.target as HTMLElement).closest('button')) return;
    pointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });

    if (pointersRef.current.size === 1) {
      gestureRef.current = {
        startSingle: { x: e.clientX, y: e.clientY },
        lastSingle: { x: e.clientX, y: e.clientY },
        maxMovePx: 0,
        wasMultiTouch: false,
        lastPinchDist: null,
        lastPinchMid: null,
      };
      suppressNextClickRef.current = false;
    } else if (pointersRef.current.size === 2) {
      abortDragPreview();
      const pts = Array.from(pointersRef.current.values());
      const box = wrapRef.current?.getBoundingClientRect();
      gestureRef.current.wasMultiTouch = true;
      gestureRef.current.lastPinchDist = distance(pts[0]!, pts[1]!);
      gestureRef.current.lastPinchMid = box
        ? {
            x: (pts[0]!.x + pts[1]!.x) / 2 - box.left,
            y: (pts[0]!.y + pts[1]!.y) / 2 - box.top,
          }
        : null;
      suppressNextClickRef.current = true;
    }
  }

  function handlePointerMove(e: PointerEvent<HTMLDivElement>) {
    if (!pointersRef.current.has(e.pointerId)) return;
    pointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });

    const wrap = wrapRef.current;
    if (!wrap) return;
    const box = wrap.getBoundingClientRect();

    if (pointersRef.current.size === 2) {
      abortDragPreview();
      const pts = Array.from(pointersRef.current.values());
      const dist = distance(pts[0]!, pts[1]!);
      const midX = (pts[0]!.x + pts[1]!.x) / 2 - box.left;
      const midY = (pts[0]!.y + pts[1]!.y) / 2 - box.top;
      const prevDist = gestureRef.current.lastPinchDist;
      const prevMid = gestureRef.current.lastPinchMid ?? { x: midX, y: midY };
      if (prevDist && prevDist > 0 && dist > 0) {
        const factor = dist / prevDist;
        setTransform((prev) =>
          zoomAroundPoint(prev, factor, midX, midY, box.width, box.height, prevMid.x, prevMid.y)
        );
      }
      gestureRef.current.lastPinchDist = dist;
      gestureRef.current.lastPinchMid = { x: midX, y: midY };
      suppressNextClickRef.current = true;
      return;
    }

    const drag = draggingItemRef.current;
    if (drag && drag.pointerId === e.pointerId && pointersRef.current.size === 1) {
      const dxPx = e.clientX - drag.startClient.x;
      const dyPx = e.clientY - drag.startClient.y;
      if (Math.hypot(dxPx, dyPx) >= 3) {
        drag.moved = true;
        suppressNextClickRef.current = true;
      }
      if (drag.moved && svgRef.current) {
        const rect = svgRef.current.getBoundingClientRect();
        const nextCoords = moveNormalizedPoint(drag.startCoords, dxPx, dyPx, rect.width, rect.height);
        drag.lastCoords = nextCoords;
        if (drag.kind === 'staged') {
          dragCallbacksRef.current.onActiveStagedMove?.(drag.index, nextCoords);
        } else {
          dragCallbacksRef.current.onHoldMove?.(drag.holdId, nextCoords);
        }
      }
      gestureRef.current.lastSingle = { x: e.clientX, y: e.clientY };
      return;
    }

    if (pointersRef.current.size === 1 && gestureRef.current.startSingle) {
      const totalMove = distance(gestureRef.current.startSingle, { x: e.clientX, y: e.clientY });
      if (totalMove > gestureRef.current.maxMovePx) {
        gestureRef.current.maxMovePx = totalMove;
      }
      if (totalMove >= TAP_MAX_MOVE_PX) {
        suppressNextClickRef.current = true;
      }

      if (isZoomed && gestureRef.current.lastSingle) {
        const dx = e.clientX - gestureRef.current.lastSingle.x;
        const dy = e.clientY - gestureRef.current.lastSingle.y;
        setTransform((prev) =>
          clampTransform(prev.scale, prev.tx + dx, prev.ty + dy, box.width, box.height)
        );
      }
      gestureRef.current.lastSingle = { x: e.clientX, y: e.clientY };
    }
  }

  function releasePointer(
    pointerId: number,
    allowSwipe = false,
    clientX?: number,
    clientY?: number
  ) {
    const drag = draggingItemRef.current;
    const wasDragging = drag?.pointerId === pointerId;
    if (wasDragging && drag) {
      draggingItemRef.current = null;
      if (drag.moved) {
        suppressNextClickRef.current = true;
        if (drag.kind === 'hold') {
          if (allowSwipe) {
            dragCallbacksRef.current.onHoldMoveEnd?.(drag.holdId, drag.lastCoords, drag.moved);
          } else {
            // pointercancel -> revert preview
            dragCallbacksRef.current.onHoldMove?.(drag.holdId, drag.startCoords);
          }
        }
      }
    }
    if (!pointersRef.current.has(pointerId)) return;
    const isLastPointer = pointersRef.current.size === 1;
    pointersRef.current.delete(pointerId);
    if (pointersRef.current.size < 2) {
      gestureRef.current.lastPinchDist = null;
      gestureRef.current.lastPinchMid = null;
    }
    if (pointersRef.current.size === 1) {
      const remaining = Array.from(pointersRef.current.values())[0]!;
      gestureRef.current.lastSingle = remaining;
    }
    if (gestureRef.current.wasMultiTouch || gestureRef.current.maxMovePx >= TAP_MAX_MOVE_PX) {
      suppressNextClickRef.current = true;
    }
    if (allowSwipe && isLastPointer && !wasDragging && swipeStateRef.current.onSwipePanel) {
      const endPoint =
        clientX !== undefined && clientY !== undefined
          ? { x: clientX, y: clientY }
          : gestureRef.current.lastSingle;
      const dir = detectHorizontalSwipe(
        gestureRef.current.startSingle,
        endPoint,
        swipeStateRef.current.isZoomed,
        gestureRef.current.wasMultiTouch
      );
      if (dir) {
        suppressNextClickRef.current = true;
        swipeStateRef.current.onSwipePanel(dir);
      }
    }
  }

  useEffect(() => {
    const onGlobalPointerEnd = (e: globalThis.PointerEvent) => {
      releasePointer(e.pointerId, e.type === 'pointerup', e.clientX, e.clientY);
    };
    const onWindowBlur = () => {
      abortDragPreview();
      pointersRef.current.clear();
      gestureRef.current.lastPinchDist = null;
      gestureRef.current.lastPinchMid = null;
      gestureRef.current.startSingle = null;
      gestureRef.current.lastSingle = null;
    };
    window.addEventListener('pointerup', onGlobalPointerEnd);
    window.addEventListener('pointercancel', onGlobalPointerEnd);
    window.addEventListener('blur', onWindowBlur);
    return () => {
      window.removeEventListener('pointerup', onGlobalPointerEnd);
      window.removeEventListener('pointercancel', onGlobalPointerEnd);
      window.removeEventListener('blur', onWindowBlur);
    };
  }, []);

  // Native non-passive listener: plain wheel scrolls the page, Ctrl/Cmd+wheel (or trackpad pinch) zooms.
  useEffect(() => {
    const wrap = wrapRef.current;
    if (!wrap) return;
    function onWheel(e: globalThis.WheelEvent) {
      if (!e.ctrlKey && !e.metaKey) return;
      e.preventDefault();
      const box = wrapRef.current?.getBoundingClientRect();
      if (!box) return;
      const cx = e.clientX - box.left;
      const cy = e.clientY - box.top;
      const factor = e.deltaY < 0 ? 1.15 : 0.87;
      setTransform((prev) => zoomAroundPoint(prev, factor, cx, cy, box.width, box.height));
    }
    wrap.addEventListener('wheel', onWheel, { passive: false });
    return () => wrap.removeEventListener('wheel', onWheel);
  }, []);

  function handlePointerEnd(e: PointerEvent<HTMLDivElement>) {
    releasePointer(e.pointerId, e.type === 'pointerup', e.clientX, e.clientY);
  }

  function consumeTapGuard(): boolean {
    if (suppressNextClickRef.current) {
      suppressNextClickRef.current = false;
      return false;
    }
    return true;
  }

  function handleSvgClick(e: MouseEvent<SVGSVGElement>) {
    if (!consumeTapGuard()) return;
    if (!svgRef.current) return;
    const rect = svgRef.current.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;

    const norm = clientToNormalized(e.clientX, e.clientY, rect);
    const pointSvg = { x: norm.x * vw, y: norm.y * vh };

    if (onHoldClick || onStagedHoldClick) {
      type Candidate = PickableHoldCandidate &
        ({ kind: 'hold'; holdId: number } | { kind: 'staged'; index: number });
      const candidates: Candidate[] = [];

      if (onHoldClick) {
        for (const h of holds) {
          candidates.push({
            key: `hold-${h.id}`,
            kind: 'hold',
            holdId: h.id,
            x: h.x,
            y: h.y,
            radius: h.radius,
            rx: h.rx,
            ry: h.ry,
            priority: h.status === 'active' ? 1 : 0,
          });
        }
      }

      if (onStagedHoldClick) {
        stagedHolds.forEach((h, idx) => {
          if (h.rejected && !includeRejectedStagedClicks) return;
          candidates.push({
            key: `staged-${idx}`,
            kind: 'staged',
            index: idx,
            x: h.x,
            y: h.y,
            radius: h.radius,
            rx: h.rx,
            ry: h.ry,
            priority: h.rejected ? 0 : 2,
          });
        });
      }

      const touch = computeTouchMetrics(rect.width, vw);
      const hit = pickHoldAtPoint(pointSvg, candidates, vw, vh, touch);
      if (hit) {
        if (hit.kind === 'staged') {
          onStagedHoldClick?.(hit.index);
        } else {
          onHoldClick?.(hit.holdId);
        }
        return;
      }
    }

    onBackgroundClick?.(norm);
  }

  const orderedHoldIndices = useMemo(() => {
    const sorted = sortIndicesByAreaDesc(holds, vw, vh);
    if (draggableHoldId == null) return sorted;
    const targetPos = sorted.findIndex((idx) => holds[idx]?.id === draggableHoldId);
    if (targetPos < 0) return sorted;
    const [moved] = sorted.splice(targetPos, 1);
    sorted.push(moved!);
    return sorted;
  }, [holds, vw, vh, draggableHoldId]);

  const orderedStagedIndices = useMemo(() => {
    const sorted = sortIndicesByAreaDesc(stagedHolds, vw, vh);
    if (activeStagedIndex == null) return sorted;
    const targetPos = sorted.indexOf(activeStagedIndex);
    if (targetPos < 0) return sorted;
    const [moved] = sorted.splice(targetPos, 1);
    sorted.push(moved!);
    return sorted;
  }, [stagedHolds, vw, vh, activeStagedIndex]);

  const wallRatio = width > 0 && height > 0 ? Number((width / height).toFixed(4)) : 0.75;

  return (
    <div
      className="wall-canvas-outer"
      style={{ '--wall-ratio': wallRatio } as CSSProperties}
    >
      <div className="wall-canvas-top-bar">
        {showLegend ? (
          <div className="wall-legend-pill">
            <span className="row" style={{ gap: 4 }}>
              <span className="grade-dot" style={{ background: 'var(--start)' }} />
              {HOLD_ROLE_LABELS.start}
            </span>
            <span className="row" style={{ gap: 4 }}>
              <span className="grade-dot" style={{ background: 'var(--hand)' }} />
              {HOLD_ROLE_LABELS.hand}
            </span>
            <span className="row" style={{ gap: 4 }}>
              <span className="grade-dot" style={{ background: 'var(--foot)' }} />
              {HOLD_ROLE_LABELS.foot}
            </span>
            <span className="row" style={{ gap: 4 }}>
              <span className="grade-dot" style={{ background: 'var(--top)' }} />
              {HOLD_ROLE_LABELS.top}
            </span>
          </div>
        ) : (
          headerLeft ?? <span />
        )}
        <div className="wall-zoom-bar">
          <button
            type="button"
            className="wall-zoom-icon-btn"
            aria-label="Perkecil"
            disabled={!isZoomed}
            onClick={() => zoomBy(0.8)}
          >
            −
          </button>
          <span className="wall-zoom-label">{transform.scale.toFixed(1)}x</span>
          <button
            type="button"
            className="wall-zoom-icon-btn"
            aria-label="Perbesar"
            disabled={transform.scale >= 4.95}
            onClick={() => zoomBy(1.25)}
          >
            +
          </button>
          {isZoomed && (
            <button
              type="button"
              className="wall-zoom-icon-btn"
              onClick={() => setTransform({ scale: 1, tx: 0, ty: 0 })}
              style={{ fontSize: '0.72rem' }}
            >
              Reset
            </button>
          )}
        </div>
      </div>
      <div
        ref={wrapRef}
        className={`wall-canvas-wrap${isZoomed ? ' is-zoomed' : ''}`}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerEnd}
        onPointerCancel={handlePointerEnd}
      >
        <div
          className="wall-canvas-stage"
        style={{
          transform: `translate(${transform.tx}px, ${transform.ty}px) scale(${transform.scale})`,
        }}
      >
        <img src={imageUrl} alt="Foto wall boulder" className="wall-canvas-img" draggable={false} />
        <svg
          ref={svgRef}
          viewBox={`0 0 ${vw} ${vh}`}
          className="wall-canvas-svg"
          onClick={handleSvgClick}
          style={{
            cursor:
              onBackgroundClick && !onHoldClick && !onStagedHoldClick
                ? 'crosshair'
                : onHoldClick || onStagedHoldClick
                  ? 'pointer'
                  : isZoomed
                    ? 'grab'
                    : 'default',
          }}
        >
          {orderedHoldIndices.map((holdIdx) => {
            const hold = holds[holdIdx]!;
            const { cx, cy, rx, ry } = getHoldSvgMetrics(hold, vw, vh);
            const sel = selectedHolds?.get(hold.id);
            const isRemoved = hold.status === 'removed';
            const isHighlighted = highlightHoldId === hold.id;
            const canDragHold = draggableHoldId === hold.id && Boolean(onHoldMove);

            let stroke = 'rgba(226, 232, 240, 0.55)';
            let fill = 'rgba(15, 23, 42, 0.12)';
            let strokeWidth = 3;
            let dash: string | undefined;

            if (isRemoved) {
              stroke = '#ef4444';
              fill = 'rgba(239, 68, 68, 0.18)';
              strokeWidth = 4;
              dash = '8 5';
            } else if (sel) {
              stroke = ROLE_COLORS[sel.role];
              fill = `${ROLE_COLORS[sel.role]}33`;
              strokeWidth = 5;
              if (sel.role === 'foot') {
                dash = '7 4';
              }
            } else if (dimUnselected) {
              stroke = 'rgba(148, 163, 184, 0.22)';
              fill = 'transparent';
              strokeWidth = 2;
            }

            if (isHighlighted) {
              stroke = '#ffffff';
              strokeWidth = 6;
            }

            const hasDoubleRing = !isRemoved && sel && (sel.role === 'start' || sel.role === 'top');

            return (
              <g
                key={hold.id}
                onPointerDown={
                  canDragHold
                    ? (e) => {
                        if (pointersRef.current.size > 0) return;
                        draggingItemRef.current = {
                          kind: 'hold',
                          holdId: hold.id,
                          pointerId: e.pointerId,
                          startClient: { x: e.clientX, y: e.clientY },
                          startCoords: { x: hold.x, y: hold.y },
                          lastCoords: { x: hold.x, y: hold.y },
                          moved: false,
                        };
                        try {
                          wrapRef.current?.setPointerCapture?.(e.pointerId);
                        } catch {
                          // ignore synthetic pointers without capture support
                        }
                      }
                    : undefined
                }
                style={{
                  cursor: canDragHold ? 'grab' : onHoldClick ? 'pointer' : 'inherit',
                  touchAction: canDragHold ? 'none' : undefined,
                }}
              >
                {canDragHold && (
                  <>
                    <ellipse
                      cx={cx}
                      cy={cy}
                      rx={Math.max(rx + 8, 18)}
                      ry={Math.max(ry + 8, 18)}
                      fill="transparent"
                    />
                    <ellipse
                      cx={cx}
                      cy={cy}
                      rx={rx + 5}
                      ry={ry + 5}
                      fill="none"
                      stroke="#ffffff"
                      strokeWidth={3}
                    />
                  </>
                )}
                {hasDoubleRing && (
                  <ellipse
                    cx={cx}
                    cy={cy}
                    rx={rx + 6}
                    ry={ry + 6}
                    fill="none"
                    stroke={ROLE_COLORS[sel.role]}
                    strokeWidth={3}
                  />
                )}
                {sel && !isRemoved && (
                  <ellipse
                    cx={cx}
                    cy={cy}
                    rx={rx}
                    ry={ry}
                    fill="none"
                    stroke="rgba(3, 5, 3, 0.85)"
                    strokeWidth={strokeWidth + 3}
                  />
                )}
                <ellipse
                  cx={cx}
                  cy={cy}
                  rx={rx}
                  ry={ry}
                  fill={fill}
                  stroke={stroke}
                  strokeWidth={strokeWidth}
                  strokeDasharray={dash}
                />

                {isRemoved && (
                  <>
                    <line
                      x1={cx - rx * 0.45}
                      y1={cy - ry * 0.45}
                      x2={cx + rx * 0.45}
                      y2={cy + ry * 0.45}
                      stroke="#ef4444"
                      strokeWidth={4}
                      strokeLinecap="round"
                    />
                    <line
                      x1={cx + rx * 0.45}
                      y1={cy - ry * 0.45}
                      x2={cx - rx * 0.45}
                      y2={cy + ry * 0.45}
                      stroke="#ef4444"
                      strokeWidth={4}
                      strokeLinecap="round"
                    />
                  </>
                )}

                {sel && !isRemoved && sel.role === 'start' && !sel.step_order && (
                  <text
                    x={cx}
                    y={cy - ry < 26 ? cy + ry + 18 : cy - ry - 8}
                    textAnchor="middle"
                    fill="#22c55e"
                    fontSize="18"
                    fontWeight="800"
                    stroke="#020617"
                    strokeWidth="4"
                    paintOrder="stroke"
                  >
                    S
                  </text>
                )}

                {sel && !isRemoved && sel.role === 'top' && !sel.step_order && (
                  <text
                    x={cx}
                    y={cy - ry < 26 ? cy + ry + 18 : cy - ry - 8}
                    textAnchor="middle"
                    fill="#ef4444"
                    fontSize="18"
                    fontWeight="800"
                    stroke="#020617"
                    strokeWidth="4"
                    paintOrder="stroke"
                  >
                    TOP
                  </text>
                )}

                {sel?.step_order && (
                  <g>
                    <circle
                      cx={cx + rx * 0.65}
                      cy={cy - ry * 0.65}
                      r={14}
                      fill="#0f172a"
                      stroke={ROLE_COLORS[sel.role]}
                      strokeWidth={3}
                    />
                    <text
                      x={cx + rx * 0.65}
                      y={cy - ry * 0.65 + 5}
                      textAnchor="middle"
                      fill="#f8fafc"
                      fontSize="15"
                      fontWeight="800"
                    >
                      {sel.step_order}
                    </text>
                  </g>
                )}
              </g>
            );
          })}

          {orderedStagedIndices.map((idx) => {
            const hold = stagedHolds[idx]!;
            const { cx, cy, rx, ry } = getHoldSvgMetrics(hold, vw, vh);
            const isSelectedStaged = activeStagedIndex === idx;
            const isActiveStaged = !hold.rejected && isSelectedStaged;
            const canDragStaged = isActiveStaged && Boolean(onActiveStagedMove);
            return (
              <g
                key={`staged-${idx}`}
                onPointerDown={
                  canDragStaged
                    ? (e) => {
                        if (pointersRef.current.size > 0) return;
                        draggingItemRef.current = {
                          kind: 'staged',
                          index: idx,
                          pointerId: e.pointerId,
                          startClient: { x: e.clientX, y: e.clientY },
                          startCoords: { x: hold.x, y: hold.y },
                          lastCoords: { x: hold.x, y: hold.y },
                          moved: false,
                        };
                        try {
                          wrapRef.current?.setPointerCapture?.(e.pointerId);
                        } catch {
                          // ignore synthetic pointers without capture support
                        }
                      }
                    : undefined
                }
                style={{
                  cursor: canDragStaged
                    ? 'grab'
                    : onStagedHoldClick
                      ? 'pointer'
                      : 'inherit',
                  touchAction: canDragStaged ? 'none' : undefined,
                }}
              >
                {canDragStaged && (
                  <ellipse
                    cx={cx}
                    cy={cy}
                    rx={Math.max(rx + 8, 18)}
                    ry={Math.max(ry + 8, 18)}
                    fill="transparent"
                  />
                )}
                {isSelectedStaged && (
                  <ellipse
                    cx={cx}
                    cy={cy}
                    rx={rx + 5}
                    ry={ry + 5}
                    fill="none"
                    stroke="#ffffff"
                    strokeWidth={3}
                  />
                )}
                <ellipse
                  cx={cx}
                  cy={cy}
                  rx={rx}
                  ry={ry}
                  fill={hold.rejected ? 'rgba(239, 68, 68, 0.08)' : 'rgba(56, 189, 248, 0.25)'}
                  stroke={hold.rejected ? '#ef4444' : isActiveStaged ? '#ffffff' : '#38bdf8'}
                  strokeWidth={hold.rejected ? 3 : isActiveStaged ? 5 : 4}
                  strokeDasharray={hold.rejected ? '3 6' : isActiveStaged ? undefined : '6 4'}
                  opacity={hold.rejected ? 0.7 : 1}
                />
                {hold.rejected && (
                  <path
                    d={`M ${cx - rx * 0.45} ${cy - ry * 0.45} L ${cx + rx * 0.45} ${cy + ry * 0.45} M ${cx + rx * 0.45} ${cy - ry * 0.45} L ${cx - rx * 0.45} ${cy + ry * 0.45}`}
                    stroke="#ef4444"
                    strokeWidth={4}
                    strokeLinecap="round"
                    opacity={0.85}
                  />
                )}
              </g>
            );
          })}
        </svg>
      </div>
    </div>
    </div>
  );
}
