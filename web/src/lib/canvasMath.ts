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

export function clampTransform(
  scale: number,
  tx: number,
  ty: number,
  boxW: number,
  boxH: number
): CanvasTransform {
  const s = clamp(scale, 1, 5);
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
