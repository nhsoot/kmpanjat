import {
  useEffect,
  useRef,
  useState,
  type MouseEvent,
  type PointerEvent,
  type ReactNode,
  type WheelEvent,
} from 'react';
import {
  clampTransform,
  clientToNormalized,
  shouldLockTouchPan,
  type CanvasTransform,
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
  selectedHolds?: Map<number, CanvasHoldSelection>;
  dimUnselected?: boolean;
  highlightHoldId?: number | null;
  showLegend?: boolean;
  headerLeft?: ReactNode;
  onHoldClick?: (holdId: number) => void;
  onStagedHoldClick?: (index: number) => void;
  onBackgroundClick?: (coords: { x: number; y: number }) => void;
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
  selectedHolds,
  dimUnselected = false,
  highlightHoldId = null,
  showLegend = false,
  headerLeft,
  onHoldClick,
  onStagedHoldClick,
  onBackgroundClick,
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
  }>({
    startSingle: null,
    lastSingle: null,
    maxMovePx: 0,
    wasMultiTouch: false,
    lastPinchDist: null,
  });
  const suppressNextClickRef = useRef(false);

  const vw = 1000;
  const vh = width > 0 && height > 0 ? Math.round((1000 * height) / width) : 1000;
  const isZoomed = shouldLockTouchPan(transform.scale);

  function zoomBy(factor: number) {
    const wrap = wrapRef.current;
    if (!wrap) return;
    const box = wrap.getBoundingClientRect();
    const cx = box.width / 2;
    const cy = box.height / 2;
    setTransform((prev) => {
      const nextScale = prev.scale * factor;
      const ux = (cx - prev.tx) / prev.scale;
      const uy = (cy - prev.ty) / prev.scale;
      const nextTx = cx - ux * nextScale;
      const nextTy = cy - uy * nextScale;
      return clampTransform(nextScale, nextTx, nextTy, box.width, box.height);
    });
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
      };
      suppressNextClickRef.current = false;
    } else if (pointersRef.current.size === 2) {
      const pts = Array.from(pointersRef.current.values());
      gestureRef.current.wasMultiTouch = true;
      gestureRef.current.lastPinchDist = distance(pts[0]!, pts[1]!);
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
      const pts = Array.from(pointersRef.current.values());
      const dist = distance(pts[0]!, pts[1]!);
      const prevDist = gestureRef.current.lastPinchDist;
      if (prevDist && prevDist > 0 && dist > 0) {
        const midX = (pts[0]!.x + pts[1]!.x) / 2 - box.left;
        const midY = (pts[0]!.y + pts[1]!.y) / 2 - box.top;
        const factor = dist / prevDist;
        setTransform((prev) => {
          const nextScale = prev.scale * factor;
          const ux = (midX - prev.tx) / prev.scale;
          const uy = (midY - prev.ty) / prev.scale;
          const nextTx = midX - ux * nextScale;
          const nextTy = midY - uy * nextScale;
          return clampTransform(nextScale, nextTx, nextTy, box.width, box.height);
        });
      }
      gestureRef.current.lastPinchDist = dist;
      suppressNextClickRef.current = true;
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

  function releasePointer(pointerId: number) {
    if (!pointersRef.current.has(pointerId)) return;
    pointersRef.current.delete(pointerId);
    if (pointersRef.current.size < 2) {
      gestureRef.current.lastPinchDist = null;
    }
    if (pointersRef.current.size === 1) {
      const remaining = Array.from(pointersRef.current.values())[0]!;
      gestureRef.current.lastSingle = remaining;
    }
    if (gestureRef.current.wasMultiTouch || gestureRef.current.maxMovePx >= TAP_MAX_MOVE_PX) {
      suppressNextClickRef.current = true;
    }
  }

  useEffect(() => {
    const onGlobalPointerEnd = (e: globalThis.PointerEvent) => {
      releasePointer(e.pointerId);
    };
    const onWindowBlur = () => {
      pointersRef.current.clear();
      gestureRef.current.lastPinchDist = null;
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

  function handlePointerEnd(e: PointerEvent<HTMLDivElement>) {
    releasePointer(e.pointerId);
  }

  function handleWheel(e: WheelEvent<HTMLDivElement>) {
    const wrap = wrapRef.current;
    if (!wrap) return;
    if (!e.ctrlKey && transform.scale <= 1.01 && e.deltaY > 0) return;
    const box = wrap.getBoundingClientRect();
    const cx = e.clientX - box.left;
    const cy = e.clientY - box.top;
    const factor = e.deltaY < 0 ? 1.15 : 0.87;
    setTransform((prev) => {
      const nextScale = prev.scale * factor;
      const ux = (cx - prev.tx) / prev.scale;
      const uy = (cy - prev.ty) / prev.scale;
      const nextTx = cx - ux * nextScale;
      const nextTy = cy - uy * nextScale;
      return clampTransform(nextScale, nextTx, nextTy, box.width, box.height);
    });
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
    if (!onBackgroundClick || !svgRef.current) return;
    const rect = svgRef.current.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    onBackgroundClick(clientToNormalized(e.clientX, e.clientY, rect));
  }

  return (
    <div className="wall-canvas-outer">
      <div className="wall-canvas-top-bar">
        {showLegend ? (
          <div className="wall-legend-pill">
            <span className="row" style={{ gap: 4 }}>
              <span className="grade-dot" style={{ background: 'var(--start)' }} />
              Start
            </span>
            <span className="row" style={{ gap: 4 }}>
              <span className="grade-dot" style={{ background: 'var(--hand)' }} />
              Hand
            </span>
            <span className="row" style={{ gap: 4 }}>
              <span className="grade-dot" style={{ background: 'var(--foot)' }} />
              Foot
            </span>
            <span className="row" style={{ gap: 4 }}>
              <span className="grade-dot" style={{ background: 'var(--top)' }} />
              Top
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
        onWheel={handleWheel}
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
          style={{ cursor: onBackgroundClick ? 'crosshair' : 'default' }}
        >
          {holds.map((hold) => {
            const cx = hold.x * vw;
            const cy = hold.y * vh;
            const r = Math.max(hold.radius * vw, 10);
            const rx = hold.rx != null ? Math.max(hold.rx * vw, 9) : r;
            const ry = hold.ry != null ? Math.max(hold.ry * vh, 9) : r;
            const sel = selectedHolds?.get(hold.id);
            const isRemoved = hold.status === 'removed';
            const isHighlighted = highlightHoldId === hold.id;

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
                onClick={(e) => {
                  if (onHoldClick) {
                    e.stopPropagation();
                    if (!consumeTapGuard()) return;
                    onHoldClick(hold.id);
                  }
                }}
                style={{ cursor: onHoldClick ? 'pointer' : 'inherit' }}
              >
                <ellipse
                  cx={cx}
                  cy={cy}
                  rx={Math.max(rx * 1.45, 24)}
                  ry={Math.max(ry * 1.45, 24)}
                  fill="transparent"
                />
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

          {stagedHolds.map((hold, idx) => {
            const cx = hold.x * vw;
            const cy = hold.y * vh;
            const r = Math.max(hold.radius * vw, 10);
            const rx = hold.rx != null ? Math.max(hold.rx * vw, 9) : r;
            const ry = hold.ry != null ? Math.max(hold.ry * vh, 9) : r;
            return (
              <g
                key={`staged-${idx}`}
                onClick={(e) => {
                  if (onStagedHoldClick) {
                    e.stopPropagation();
                    if (!consumeTapGuard()) return;
                    onStagedHoldClick(idx);
                  }
                }}
                style={{ cursor: onStagedHoldClick ? 'pointer' : 'inherit' }}
              >
                <ellipse
                  cx={cx}
                  cy={cy}
                  rx={Math.max(rx * 1.4, 22)}
                  ry={Math.max(ry * 1.4, 22)}
                  fill="transparent"
                />
                <ellipse
                  cx={cx}
                  cy={cy}
                  rx={rx}
                  ry={ry}
                  fill={hold.rejected ? 'rgba(239, 68, 68, 0.08)' : 'rgba(56, 189, 248, 0.25)'}
                  stroke={hold.rejected ? '#ef4444' : '#38bdf8'}
                  strokeWidth={hold.rejected ? 3 : 4}
                  strokeDasharray={hold.rejected ? '3 6' : '6 4'}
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
