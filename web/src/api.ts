import type {
  AttemptOutcome,
  AuthUser,
  FeedItem,
  Grade,
  HoldRole,
  LeaderboardResponse,
  ProblemDetail,
  ProblemMode,
  ProblemSummary,
  WallDetailResponse,
  WallHold,
  WallSnapshot,
} from './types.ts';

export class ApiError extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

async function requestJson<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    credentials: 'include',
    ...init,
    headers: {
      ...(init?.body instanceof FormData ? {} : { 'Content-Type': 'application/json' }),
      ...(init?.headers ?? {}),
    },
  });

  const text = await res.text();
  let data: Record<string, unknown> = {};
  if (text) {
    try {
      data = JSON.parse(text) as Record<string, unknown>;
    } catch {
      data = {};
    }
  }

  if (!res.ok) {
    throw new ApiError(res.status, (data.error as string) || `Request gagal (${res.status})`);
  }

  return data as T;
}

export const api = {
  me(): Promise<{ user: AuthUser }> {
    return requestJson('/api/auth/me');
  },

  register(nickname: string, pin: string): Promise<{ user: AuthUser; token: string }> {
    return requestJson('/api/auth/register', {
      method: 'POST',
      body: JSON.stringify({ nickname, pin }),
    });
  },

  login(nickname: string, pin: string): Promise<{ user: AuthUser; token: string }> {
    return requestJson('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ nickname, pin }),
    });
  },

  logout(): Promise<{ ok: boolean }> {
    return requestJson('/api/auth/logout', { method: 'POST' });
  },

  getWall(slug = 'xwasi'): Promise<WallDetailResponse> {
    return requestJson(`/api/walls/${encodeURIComponent(slug)}`);
  },

  uploadSnapshot(
    slug: string,
    file: File,
    note: string,
    panelLabel = 'Papan 1',
    panelOrder?: number
  ): Promise<{ snapshot: WallSnapshot }> {
    const form = new FormData();
    form.append('image', file);
    if (note.trim()) form.append('note', note.trim());
    if (panelLabel.trim()) form.append('panel_label', panelLabel.trim());
    if (panelOrder !== undefined && Number.isInteger(panelOrder)) {
      form.append('panel_order', String(panelOrder));
    }
    return requestJson(`/api/walls/${encodeURIComponent(slug)}/snapshots`, {
      method: 'POST',
      body: form,
    });
  },

  patchSnapshot(
    snapshotId: number,
    patch: {
      panel_label?: string;
      panel_order?: number;
      is_active?: boolean;
      note?: string;
    }
  ): Promise<{ snapshot: WallSnapshot }> {
    return requestJson(`/api/snapshots/${snapshotId}`, {
      method: 'PATCH',
      body: JSON.stringify(patch),
    });
  },

  getSnapshotHolds(snapshotId: number): Promise<{ holds: WallHold[] }> {
    return requestJson(`/api/snapshots/${snapshotId}/holds`);
  },

  addSnapshotHolds(
    snapshotId: number,
    holds: Array<{ x: number; y: number; radius: number; rx?: number | null; ry?: number | null }>
  ): Promise<{ holds: WallHold[] }> {
    return requestJson(`/api/snapshots/${snapshotId}/holds`, {
      method: 'POST',
      body: JSON.stringify({ holds }),
    });
  },

  deleteSnapshotHolds(snapshotId: number): Promise<{ ok: boolean; deleted: number }> {
    return requestJson(`/api/snapshots/${snapshotId}/holds`, {
      method: 'DELETE',
    });
  },

  detectSnapshotHolds(snapshotId: number): Promise<{
    candidates: Array<{ x: number; y: number; radius: number; rx: number; ry: number }>;
    skipped_existing: number;
    model: string;
  }> {
    return requestJson(`/api/snapshots/${snapshotId}/detect-holds`, {
      method: 'POST',
    });
  },

  patchHold(
    holdId: number,
    patch: {
      x?: number;
      y?: number;
      radius?: number;
      rx?: number | null;
      ry?: number | null;
      status?: 'active' | 'removed';
    }
  ): Promise<{ hold: WallHold }> {
    return requestJson(`/api/holds/${holdId}`, {
      method: 'PATCH',
      body: JSON.stringify(patch),
    });
  },

  deleteHold(holdId: number): Promise<{ ok: boolean; id: number }> {
    return requestJson(`/api/holds/${holdId}`, { method: 'DELETE' });
  },

  createGrade(
    slug: string,
    payload: { label: string; color: string; rank_order: number }
  ): Promise<{ grade: Grade }> {
    return requestJson(`/api/walls/${encodeURIComponent(slug)}/grades`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  patchGrade(
    gradeId: number,
    payload: { label?: string; color?: string; rank_order?: number }
  ): Promise<{ grade: Grade }> {
    return requestJson(`/api/grades/${gradeId}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    });
  },

  deleteGrade(gradeId: number): Promise<{ ok: boolean }> {
    return requestJson(`/api/grades/${gradeId}`, { method: 'DELETE' });
  },

  listProblems(
    slug: string,
    params?: {
      grade_id?: number;
      mode?: ProblemMode | '';
      unclaimed_fa?: boolean;
      watchlist?: boolean;
      unsent?: boolean;
      q?: string;
      sort?: 'newest' | 'sends' | 'grade_asc' | 'grade_desc';
    }
  ): Promise<{ problems: ProblemSummary[] }> {
    const qs = new URLSearchParams();
    if (params?.grade_id) qs.set('grade_id', String(params.grade_id));
    if (params?.mode) qs.set('mode', params.mode);
    if (params?.unclaimed_fa) qs.set('unclaimed_fa', '1');
    if (params?.watchlist) qs.set('watchlist', '1');
    if (params?.unsent) qs.set('unsent', '1');
    if (params?.q?.trim()) qs.set('q', params.q.trim());
    if (params?.sort) qs.set('sort', params.sort);
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return requestJson(`/api/walls/${encodeURIComponent(slug)}/problems${suffix}`);
  },

  addWatchlist(problemId: number): Promise<{ in_watchlist: boolean }> {
    return requestJson(`/api/problems/${problemId}/watchlist`, { method: 'POST' });
  },

  removeWatchlist(problemId: number): Promise<{ in_watchlist: boolean }> {
    return requestJson(`/api/problems/${problemId}/watchlist`, { method: 'DELETE' });
  },

  createProblem(
    slug: string,
    payload: {
      name: string;
      description?: string;
      grade_id?: number;
      snapshot_id?: number;
      parent_problem_id?: number | null;
      mode: ProblemMode;
      holds: Array<{ hold_id: number; role: HoldRole; step_order?: number | null }>;
    }
  ): Promise<{ problem: ProblemDetail }> {
    return requestJson(`/api/walls/${encodeURIComponent(slug)}/problems`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  getProblem(id: number): Promise<{ problem: ProblemDetail }> {
    return requestJson(`/api/problems/${id}`);
  },

  patchProblem(
    id: number,
    payload: {
      name?: string;
      description?: string;
      grade_id?: number;
      status?: 'active' | 'archived';
      mode?: ProblemMode;
      holds?: Array<{ hold_id: number; role: HoldRole; step_order?: number | null }>;
    }
  ): Promise<{ problem: ProblemDetail }> {
    return requestJson(`/api/problems/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    });
  },

  logAttempt(
    problemId: number,
    payload: { outcome: AttemptOutcome; fell_hold_id?: number | null; note?: string }
  ): Promise<{ attempt: unknown; is_fa: boolean; claimed_fa: boolean }> {
    return requestJson(`/api/problems/${problemId}/attempts`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  getFeed(slug = 'xwasi', limit = 30): Promise<{ feed: FeedItem[] }> {
    return requestJson(`/api/walls/${encodeURIComponent(slug)}/feed?limit=${limit}`);
  },

  getLeaderboard(
    slug = 'xwasi',
    period: 'month' | 'all' = 'month',
    month?: string
  ): Promise<LeaderboardResponse> {
    const qs = new URLSearchParams({ period });
    if (month) qs.set('month', month);
    return requestJson(`/api/walls/${encodeURIComponent(slug)}/leaderboard?${qs.toString()}`);
  },
};
