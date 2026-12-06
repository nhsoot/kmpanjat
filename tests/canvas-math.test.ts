import { describe, it, expect } from 'vitest';
import {
  clientToNormalized,
  clampTransform,
  detectHorizontalSwipe,
  moveNormalizedPoint,
  nextHoldRole,
  shouldLockTouchPan,
  zoomAroundPoint,
} from '../web/src/lib/canvasMath.ts';

describe('canvasMath', () => {
  it('converts client coordinates to normalized [0, 1] coordinates and clamps out-of-bounds', () => {
    const rect = { left: 100, top: 50, width: 400, height: 200 };

    expect(clientToNormalized(300, 150, rect)).toEqual({ x: 0.5, y: 0.5 });
    expect(clientToNormalized(100, 50, rect)).toEqual({ x: 0, y: 0 });
    expect(clientToNormalized(500, 250, rect)).toEqual({ x: 1, y: 1 });
    expect(clientToNormalized(20, -10, rect)).toEqual({ x: 0, y: 0 });
    expect(clientToNormalized(900, 500, rect)).toEqual({ x: 1, y: 1 });
    expect(clientToNormalized(100, 100, { left: 0, top: 0, width: 0, height: 0 })).toEqual({
      x: 0,
      y: 0,
    });
  });

  it('clamps scale to [1, 5] and translation within zoomed viewport bounds', () => {
    expect(clampTransform(0.5, 40, -30, 400, 600)).toEqual({ scale: 1, tx: 0, ty: 0 });
    expect(clampTransform(8, -100, -100, 400, 600)).toEqual({ scale: 5, tx: -100, ty: -100 });
    expect(clampTransform(2, 50, -700, 400, 600)).toEqual({ scale: 2, tx: 0, ty: -600 });
    expect(clampTransform(2, -500, 20, 400, 600)).toEqual({ scale: 2, tx: -400, ty: 0 });
  });

  it('cycles hold roles null -> hand -> start -> foot -> top -> null', () => {
    expect(nextHoldRole(null)).toBe('hand');
    expect(nextHoldRole(undefined)).toBe('hand');
    expect(nextHoldRole('hand')).toBe('start');
    expect(nextHoldRole('start')).toBe('foot');
    expect(nextHoldRole('foot')).toBe('top');
    expect(nextHoldRole('top')).toBeNull();
  });

  it('shouldLockTouchPan enables touch pan lock only above 1.01x zoom', () => {
    expect(shouldLockTouchPan(1)).toBe(false);
    expect(shouldLockTouchPan(1.01)).toBe(false);
    expect(shouldLockTouchPan(1.25)).toBe(true);
  });

  it('zoomAroundPoint does not drift translation when zoom is already clamped at 5x or 1x', () => {
    const maxed = { scale: 5, tx: -400, ty: -600 };
    expect(zoomAroundPoint(maxed, 1.35, 180, 220, 400, 600)).toEqual(maxed);

    const minned = { scale: 1, tx: 0, ty: 0 };
    expect(zoomAroundPoint(minned, 0.7, 180, 220, 400, 600)).toEqual(minned);

    expect(zoomAroundPoint({ scale: 2, tx: -100, ty: -100 }, 1.5, 200, 200, 400, 600)).toEqual({
      scale: 3,
      tx: -250,
      ty: -250,
    });
  });

  it('moveNormalizedPoint shifts hold proportionally to zoomed rect and clamps to [0, 1]', () => {
    expect(moveNormalizedPoint({ x: 0.5, y: 0.5 }, 100, -50, 1000, 500)).toEqual({
      x: 0.6,
      y: 0.4,
    });
    expect(moveNormalizedPoint({ x: 0.95, y: 0.05 }, 200, -200, 500, 500)).toEqual({
      x: 1,
      y: 0,
    });
  });

  it('detectHorizontalSwipe fires only on clear horizontal single-finger swipe at 1x zoom', () => {
    expect(detectHorizontalSwipe({ x: 200, y: 300 }, { x: 120, y: 310 }, false, false)).toBe('next');
    expect(detectHorizontalSwipe({ x: 100, y: 300 }, { x: 180, y: 290 }, false, false)).toBe('prev');
    expect(detectHorizontalSwipe({ x: 200, y: 300 }, { x: 120, y: 310 }, true, false)).toBeNull();
    expect(detectHorizontalSwipe({ x: 200, y: 300 }, { x: 120, y: 310 }, false, true)).toBeNull();
    expect(detectHorizontalSwipe({ x: 200, y: 300 }, { x: 165, y: 305 }, false, false)).toBeNull();
    expect(detectHorizontalSwipe({ x: 200, y: 300 }, { x: 130, y: 380 }, false, false)).toBeNull();
  });
});
