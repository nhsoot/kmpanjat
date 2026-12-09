import { describe, expect, it } from 'vitest';
import {
  applyDraftHoldTap,
  buildDraftFromProblemHolds,
  switchDraftMode,
  type DraftHold,
} from '../web/src/lib/problemDraft.ts';

describe('problemDraft helpers', () => {
  it('adds, updates role, toggles off, and erases holds in normal mode', () => {
    let draft: DraftHold[] = [];
    draft = applyDraftHoldTap(draft, 10, 'normal', 'start');
    expect(draft).toEqual([{ hold_id: 10, role: 'start', step_order: null }]);

    // Tapping same hold with different role updates its role
    draft = applyDraftHoldTap(draft, 10, 'normal', 'hand');
    expect(draft).toEqual([{ hold_id: 10, role: 'hand', step_order: null }]);

    // Tapping same hold with same role removes it
    draft = applyDraftHoldTap(draft, 10, 'normal', 'hand');
    expect(draft).toEqual([]);

    // Erase brush removes selected hold
    draft = applyDraftHoldTap([{ hold_id: 10, role: 'start', step_order: null }], 10, 'normal', 'erase');
    expect(draft).toEqual([]);
  });

  it('appends sequential step_order and renumbers on removal in addon mode', () => {
    let draft: DraftHold[] = [];
    draft = applyDraftHoldTap(draft, 1, 'addon', 'start');
    draft = applyDraftHoldTap(draft, 2, 'addon', 'hand');
    draft = applyDraftHoldTap(draft, 3, 'addon', 'top');
    expect(draft.map((h) => [h.hold_id, h.step_order])).toEqual([
      [1, 1],
      [2, 2],
      [3, 3],
    ]);

    // Removing middle hold renumbers remaining holds 1..2
    draft = applyDraftHoldTap(draft, 2, 'addon', 'hand');
    expect(draft.map((h) => [h.hold_id, h.step_order])).toEqual([
      [1, 1],
      [3, 2],
    ]);
  });

  it('uses start for first hold and hand for subsequent holds when addon tap occurs with erase brush', () => {
    let draft = applyDraftHoldTap([], 5, 'addon', 'erase');
    expect(draft).toEqual([{ hold_id: 5, role: 'start', step_order: 1 }]);
    draft = applyDraftHoldTap(draft, 6, 'addon', 'erase');
    expect(draft).toEqual([
      { hold_id: 5, role: 'start', step_order: 1 },
      { hold_id: 6, role: 'hand', step_order: 2 },
    ]);
  });

  it('switches draft between normal and addon modes preserving order', () => {
    const normal: DraftHold[] = [
      { hold_id: 1, role: 'start', step_order: null },
      { hold_id: 2, role: 'top', step_order: null },
    ];
    const asAddon = switchDraftMode(normal, 'addon');
    expect(asAddon).toEqual([
      { hold_id: 1, role: 'start', step_order: 1 },
      { hold_id: 2, role: 'top', step_order: 2 },
    ]);
    expect(switchDraftMode(asAddon, 'normal')).toEqual(normal);
  });

  it('copies only active holds present in wall activeIds and reports dropped count', () => {
    const activeIds = new Set([1, 3]);
    const res = buildDraftFromProblemHolds(
      [
        { hold_id: 1, role: 'start', status: 'active', step_order: 1 },
        { hold_id: 2, role: 'hand', status: 'removed', step_order: 2 },
        { hold_id: 99, role: 'hand', status: 'active', step_order: 3 },
        { hold_id: 3, role: 'top', status: 'active', step_order: 4 },
      ],
      'addon',
      activeIds
    );
    expect(res.droppedCount).toBe(2);
    expect(res.draftHolds).toEqual([
      { hold_id: 1, role: 'start', step_order: 1 },
      { hold_id: 3, role: 'top', step_order: 2 },
    ]);
  });
});
