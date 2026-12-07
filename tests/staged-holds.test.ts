import { describe, it, expect } from 'vitest';
import {
  acceptedOnly,
  rejectedCount,
  restoreAll,
  scaleHoldSize,
  toggleRejected,
  type StagedDraft,
} from '../web/src/lib/stagedHolds.ts';

const base = (): StagedDraft[] => [
  { x: 0.1, y: 0.1, radius: 0.03, rx: 0.02, ry: 0.02 },
  { x: 0.5, y: 0.5, radius: 0.03 },
  { x: 0.9, y: 0.9, radius: 0.03 },
];

describe('stagedHolds soft-reject', () => {
  it('toggleRejected flips one item without removing it and is its own inverse', () => {
    const a = base();
    const b = toggleRejected(a, 1);
    expect(b).toHaveLength(3);
    expect(b[1]!.rejected).toBe(true);
    expect(b[0]!.rejected).toBeFalsy();
    expect(a[1]!.rejected).toBeUndefined();
    const c = toggleRejected(b, 1);
    expect(c[1]!.rejected).toBe(false);
    expect(rejectedCount(c)).toBe(0);
  });

  it('ignores out-of-range indexes', () => {
    const a = base();
    expect(toggleRejected(a, 7)).toBe(a);
    expect(toggleRejected(a, -1)).toBe(a);
  });

  it('acceptedOnly drops rejected items and strips the rejected flag', () => {
    const l = toggleRejected(toggleRejected(base(), 0), 2);
    const out = acceptedOnly(l);
    expect(out).toEqual([{ x: 0.5, y: 0.5, radius: 0.03 }]);
    expect('rejected' in out[0]!).toBe(false);
  });

  it('restoreAll clears every rejection', () => {
    const l = toggleRejected(toggleRejected(base(), 0), 2);
    expect(rejectedCount(l)).toBe(2);
    const r = restoreAll(l);
    expect(rejectedCount(r)).toBe(0);
    expect(acceptedOnly(r)).toHaveLength(3);
  });

  it('scaleHoldSize scales elliptical rx/ry proportionally and clamps to safe bounds', () => {
    const shrunk = scaleHoldSize({ radius: 0.08, rx: 0.14, ry: 0.1 }, 0.04);
    expect(shrunk).toEqual({ radius: 0.04, rx: 0.07, ry: 0.05 });

    const clampedHigh = scaleHoldSize({ radius: 0.04, rx: 0.2, ry: 0.1 }, 0.12);
    expect(clampedHigh.radius).toBe(0.12);
    expect(clampedHigh.rx).toBe(0.24);
    expect(clampedHigh.ry).toBe(0.24);
  });

  it('scaleHoldSize keeps circular holds without rx/ry unchanged as circles', () => {
    const resized = scaleHoldSize({ radius: 0.028 }, 0.014);
    expect(resized).toEqual({ radius: 0.014 });
    expect('rx' in resized).toBe(false);
    expect('ry' in resized).toBe(false);
  });
});
