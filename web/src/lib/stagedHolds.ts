export interface StagedDraft {
  x: number;
  y: number;
  radius: number;
  rx?: number | null;
  ry?: number | null;
  rejected?: boolean;
}

export type AcceptedHold = Omit<StagedDraft, 'rejected'>;

export function toggleRejected<T extends StagedDraft>(list: T[], index: number): T[] {
  if (index < 0 || index >= list.length) return list;
  return list.map((h, i) => (i === index ? { ...h, rejected: !h.rejected } : h));
}

export function restoreAll<T extends StagedDraft>(list: T[]): T[] {
  return list.map((h) => (h.rejected ? { ...h, rejected: false } : h));
}

export function rejectedCount(list: StagedDraft[]): number {
  return list.reduce((n, h) => (h.rejected ? n + 1 : n), 0);
}

export function acceptedOnly(list: StagedDraft[]): AcceptedHold[] {
  return list
    .filter((h) => !h.rejected)
    .map(({ rejected: _rejected, ...rest }) => rest);
}
