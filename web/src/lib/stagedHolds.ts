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

function round4(value: number): number {
  return Math.round(value * 10000) / 10000;
}

export function scaleHoldSize(
  hold: { radius: number; rx?: number | null; ry?: number | null },
  nextRadius: number
): { radius: number; rx?: number | null; ry?: number | null } {
  const clampedRadius = round4(Math.min(0.24, Math.max(0.008, nextRadius)));
  if (hold.rx != null || hold.ry != null) {
    const scale = hold.radius > 0 ? clampedRadius / hold.radius : 1;
    return {
      radius: clampedRadius,
      ...(hold.rx != null ? { rx: round4(Math.min(0.24, Math.max(0.006, hold.rx * scale))) } : {}),
      ...(hold.ry != null ? { ry: round4(Math.min(0.24, Math.max(0.006, hold.ry * scale))) } : {}),
    };
  }
  return { radius: clampedRadius };
}
