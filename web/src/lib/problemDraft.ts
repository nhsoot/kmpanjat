import type { HoldRole, ProblemMode } from '../types.ts';

export interface DraftHold {
  hold_id: number;
  role: HoldRole;
  step_order: number | null;
}

export type DraftBrushRole = HoldRole | 'erase';

export function switchDraftMode(prev: DraftHold[], nextMode: ProblemMode): DraftHold[] {
  if (nextMode === 'addon') {
    return prev.map((h, idx) => ({ ...h, step_order: h.step_order ?? idx + 1 }));
  }
  return prev.map((h) => ({ ...h, step_order: null }));
}

export function applyDraftHoldTap(
  prev: DraftHold[],
  holdId: number,
  mode: ProblemMode,
  brushRole: DraftBrushRole
): DraftHold[] {
  const existingIdx = prev.findIndex((h) => h.hold_id === holdId);

  if (mode === 'addon') {
    if (existingIdx >= 0) {
      const filtered = prev.filter((h) => h.hold_id !== holdId);
      return filtered.map((h, idx) => ({ ...h, step_order: idx + 1 }));
    }
    const effectiveRole: HoldRole =
      brushRole === 'erase' ? (prev.length === 0 ? 'start' : 'hand') : brushRole;
    return [
      ...prev,
      { hold_id: holdId, role: effectiveRole, step_order: prev.length + 1 },
    ];
  }

  if (brushRole === 'erase') {
    return prev.filter((h) => h.hold_id !== holdId);
  }

  if (existingIdx >= 0) {
    if (prev[existingIdx]!.role === brushRole) {
      return prev.filter((h) => h.hold_id !== holdId);
    }
    return prev.map((h) => (h.hold_id === holdId ? { ...h, role: brushRole } : h));
  }

  return [...prev, { hold_id: holdId, role: brushRole, step_order: null }];
}

export function buildDraftFromProblemHolds(
  sourceHolds: Array<{
    hold_id: number;
    role: HoldRole;
    status: 'active' | 'removed';
    step_order: number | null;
  }>,
  mode: ProblemMode,
  activeIds: Set<number>
): { draftHolds: DraftHold[]; droppedCount: number } {
  const kept = sourceHolds.filter((h) => h.status === 'active' && activeIds.has(h.hold_id));
  const droppedCount = sourceHolds.length - kept.length;
  const draftHolds: DraftHold[] = kept.map((h, idx) => ({
    hold_id: h.hold_id,
    role: h.role,
    step_order: mode === 'addon' ? idx + 1 : null,
  }));
  return { draftHolds, droppedCount };
}
