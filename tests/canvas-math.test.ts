import { describe, it, expect } from 'vitest';
import {
  clientToNormalized,
  clampTransform,
  computeTouchMetrics,
  detectHorizontalSwipe,
  getHoldSvgMetrics,
  moveNormalizedPoint,
  nextHoldRole,
  pickHoldAtPoint,
  shouldLockTouchPan,
  sortIndicesByAreaDesc,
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

  it('getHoldSvgMetrics computes ellipse axes and area with minimum visual floor', () => {
    const circle = getHoldSvgMetrics({ x: 0.5, y: 0.25, radius: 0.02 }, 1000, 1200);
    expect(circle).toEqual({ cx: 500, cy: 300, rx: 20, ry: 20, area: 400 });

    const tiny = getHoldSvgMetrics({ x: 0.1, y: 0.1, radius: 0.004 }, 1000, 1000);
    expect(tiny.rx).toBe(10);
    expect(tiny.ry).toBe(10);

    const ell = getHoldSvgMetrics(
      { x: 0.5, y: 0.5, radius: 0.04, rx: 0.12, ry: 0.08 },
      1000,
      1500
    );
    expect(ell).toEqual({ cx: 500, cy: 750, rx: 120, ry: 120, area: 14400 });
  });

  it('sortIndicesByAreaDesc places largest volumes first and smallest holds last (on top)', () => {
    const items = [
      { x: 0.5, y: 0.6, radius: 0.012 }, // idx 0: small (area 144)
      { x: 0.5, y: 0.5, radius: 0.08, rx: 0.14, ry: 0.12 }, // idx 1: huge volume
      { x: 0.2, y: 0.2, radius: 0.03 }, // idx 2: medium (area 900)
      { x: 0.8, y: 0.8, radius: 0.012 }, // idx 3: small tie -> stays after idx 0
    ];
    expect(sortIndicesByAreaDesc(items, 1000, 1000)).toEqual([1, 2, 0, 3]);
  });

  it('computeTouchMetrics shrinks SVG touch padding proportionally as zoom increases', () => {
    const zoomedOut = computeTouchMetrics(360, 1000);
    const zoomedIn = computeTouchMetrics(1368, 1000);
    expect(zoomedIn.padSvg).toBeLessThan(zoomedOut.padSvg);
    expect(zoomedIn.padSvg).toBeGreaterThanOrEqual(4);
    expect(zoomedOut.padSvg).toBeLessThanOrEqual(22);
    expect(computeTouchMetrics(0, 1000)).toEqual({ padSvg: 10, tightPadSvg: 4.5, minTapSvg: 18 });
  });

  it('pickHoldAtPoint selects a small hold nested inside a large volume and avoids 1.45x volume bloat', () => {
    const volume = { key: 'vol', x: 0.5, y: 0.5, radius: 0.08, rx: 0.15, ry: 0.15 };
    const yellow = { key: 'yel', x: 0.5, y: 0.6, radius: 0.012 };
    const touch = computeTouchMetrics(1368, 1000); // ~3.8x zoom on 360px mobile

    // Tap directly on yellow hold inside volume -> yellow wins
    expect(pickHoldAtPoint({ x: 500, y: 600 }, [volume, yellow], 1000, 1000, touch)?.key).toBe('yel');
    // Tap 2 SVG units outside yellow stroke (still inside volume) -> yellow still wins via tightPadSvg
    expect(pickHoldAtPoint({ x: 514, y: 600 }, [volume, yellow], 1000, 1000, touch)?.key).toBe('yel');
    // Tap volume body away from yellow hold -> volume wins
    expect(pickHoldAtPoint({ x: 500, y: 500 }, [volume, yellow], 1000, 1000, touch)?.key).toBe('vol');
    // Tap bare wall 25 SVG units outside volume edge (500+150+25=675; old 1.45x hit-box reached 717.5) -> null
    expect(pickHoldAtPoint({ x: 500, y: 675 }, [volume, yellow], 1000, 1000, touch)).toBeNull();
  });

  it('pickHoldAtPoint grants touch forgiveness on bare wall and breaks ties by priority and distance', () => {
    const touch1x = computeTouchMetrics(360, 1000);
    const tiny = { key: 'tiny', x: 0.2, y: 0.8, radius: 0.01 };
    // 20 SVG units (~7px at 1x) off-center from tiny hold on bare wall -> still picked
    expect(pickHoldAtPoint({ x: 220, y: 800 }, [tiny], 1000, 1000, touch1x)?.key).toBe('tiny');

    // Equal-area overlapping holds -> higher priority wins
    const rejected = { key: 'rej', x: 0.5, y: 0.5, radius: 0.02, priority: 0 };
    const active = { key: 'act', x: 0.5, y: 0.5, radius: 0.02, priority: 2 };
    expect(pickHoldAtPoint({ x: 500, y: 500 }, [rejected, active], 1000, 1000, touch1x)?.key).toBe(
      'act'
    );

    // Equal-area adjacent holds -> closer center wins
    const left = { key: 'L', x: 0.48, y: 0.5, radius: 0.02 };
    const right = { key: 'R', x: 0.52, y: 0.5, radius: 0.02 };
    expect(pickHoldAtPoint({ x: 495, y: 500 }, [left, right], 1000, 1000, touch1x)?.key).toBe('L');
  });
});
