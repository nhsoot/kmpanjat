import { describe, it, expect } from 'vitest';
import {
  acceptedOnly,
  rejectedCount,
  restoreAll,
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
});
