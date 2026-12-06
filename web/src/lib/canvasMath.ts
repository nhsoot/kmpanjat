import type { HoldRole } from '../types.ts';

export interface SimpleRect {
  left: number;
  top: number;
  width: number;
  height: number;
}

export interface CanvasTransform {
  scale: number;
  tx: number;
  ty: number;
}

function clamp(value: number, min: number, max: number): number {
  const clamped = Math.min(max, Math.max(min, value));
  return clamped === 0 ? 0 : clamped;
}

export function clientToNormalized(
  clientX: number,
  clientY: number,
  rect: SimpleRect
): { x: number; y: number } {
  if (rect.width <= 0 || rect.height <= 0) {
    return { x: 0, y: 0 };
  }
  return {
    x: clamp((clientX - rect.left) / rect.width, 0, 1),
    y: clamp((clientY - rect.top) / rect.height, 0, 1),
  };
}

export function moveNormalizedPoint(
  start: { x: number; y: number },
  dxPx: number,
  dyPx: number,
  rectWidth: number,
  rectHeight: number
): { x: number; y: number } {
  if (rectWidth <= 0 || rectHeight <= 0) {
    return start;
  }
  const nextX = clamp(start.x + dxPx / rectWidth, 0, 1);
  const nextY = clamp(start.y + dyPx / rectHeight, 0, 1);
  return {
    x: Math.round(nextX * 10000) / 10000,
    y: Math.round(nextY * 10000) / 10000,
  };
}
export const MIN_SCALE = 1;
export const MAX_SCALE = 5;

export function clampTransform(
  scale: number,
  tx: number,
  ty: number,
  boxW: number,
  boxH: number
): CanvasTransform {
  const s = clamp(scale, MIN_SCALE, MAX_SCALE);
  const safeW = Math.max(0, boxW);
  const safeH = Math.max(0, boxH);
  const minTx = -safeW * (s - 1);
  const minTy = -safeH * (s - 1);
  return {
    scale: s,
    tx: clamp(tx, minTx, 0),
    ty: clamp(ty, minTy, 0),
  };
}

export function zoomAroundPoint(
  prev: CanvasTransform,
  factor: number,
  focalX: number,
  focalY: number,
  boxW: number,
  boxH: number,
  prevFocalX = focalX,
  prevFocalY = focalY
): CanvasTransform {
  const nextScale = clamp(prev.scale * factor, MIN_SCALE, MAX_SCALE);
  const safePrevScale = prev.scale > 0 ? prev.scale : 1;
  const ux = (prevFocalX - prev.tx) / safePrevScale;
  const uy = (prevFocalY - prev.ty) / safePrevScale;
  const nextTx = focalX - ux * nextScale;
  const nextTy = focalY - uy * nextScale;
  return clampTransform(nextScale, nextTx, nextTy, boxW, boxH);
}

const ROLE_CYCLE: HoldRole[] = ['hand', 'start', 'foot', 'top'];

export function nextHoldRole(current: HoldRole | null | undefined): HoldRole | null {
  if (!current) return 'hand';
  const idx = ROLE_CYCLE.indexOf(current);
  if (idx < 0 || idx === ROLE_CYCLE.length - 1) {
    return null;
  }
  return ROLE_CYCLE[idx + 1]!;
}

export function shouldLockTouchPan(scale: number): boolean {
  return scale > 1.01;
}

export function detectHorizontalSwipe(
  start: { x: number; y: number } | null,
  end: { x: number; y: number } | null,
  isZoomed: boolean,
  wasMultiTouch: boolean
): 'prev' | 'next' | null {
  if (!start || !end || isZoomed || wasMultiTouch) return null;
  const dx = end.x - start.x;
  const dy = end.y - start.y;
  if (Math.abs(dx) < 56) return null;
  if (Math.abs(dx) <= Math.abs(dy) * 1.5) return null;
  return dx < 0 ? 'next' : 'prev';
}
