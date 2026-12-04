import { Hono } from 'hono';
import type { DatabaseSync } from 'node:sqlite';
import type { AppEnv } from '../middleware/auth.js';

export type LeaderboardPeriod = 'month' | 'all';

export interface ScoreRow {
  user_id: number;
  nickname: string;
  score: number;
  sends: number;
  flashes: number;
}

export interface FaRow {
  user_id: number;
  nickname: string;
  fa_count: number;
}

export interface VolumeRow {
  user_id: number;
  nickname: string;
  sends: number;
}

export interface SetterRow {
  user_id: number;
  nickname: string;
  unique_climbers: number;
  problems_set: number;
}

export interface LeaderboardResult {
  period: LeaderboardPeriod;
  month: string;
  score: ScoreRow[];
  fa: FaRow[];
  volume: VolumeRow[];
  setter: SetterRow[];
}

const MONTH_RE = /^\d{4}-(0[1-9]|1[0-2])$/;

export function computeLeaderboards(
  db: DatabaseSync,
  wallId: number,
  period: LeaderboardPeriod,
  month: string
): LeaderboardResult {
  const inPeriod = (ts: string) => period === 'all' || ts.slice(0, 7) === month;

  const problems = db
    .prepare(
      `SELECT p.id, p.setter_id, u.nickname AS setter_nickname
       FROM problems p
       JOIN users u ON u.id = p.setter_id
       WHERE p.wall_id = ?`
    )
    .all(wallId) as Array<{ id: number; setter_id: number; setter_nickname: string }>;

  const problemSetterMap = new Map<number, { setter_id: number; setter_nickname: string }>();
  for (const p of problems) {
    problemSetterMap.set(p.id, { setter_id: p.setter_id, setter_nickname: p.setter_nickname });
  }

  const attempts = db
    .prepare(
      `SELECT a.id, a.problem_id, a.user_id, u.nickname, a.outcome, a.created_at
       FROM attempts a
       JOIN problems p ON p.id = a.problem_id
       JOIN users u ON u.id = a.user_id
       WHERE p.wall_id = ?
       ORDER BY a.created_at ASC, a.id ASC`
    )
    .all(wallId) as Array<{
    id: number;
    problem_id: number;
    user_id: number;
    nickname: string;
    outcome: 'try' | 'send' | 'flash';
    created_at: string;
  }>;

  // All-time first completion per (problem_id, user_id) and all-time FA per problem
  const firstCompletionByProblem = new Map<
    number,
    Map<number, { user_id: number; nickname: string; outcome: 'send' | 'flash'; created_at: string }>
  >();
  const faByProblem = new Map<number, { user_id: number; nickname: string; created_at: string }>();

  const volumeByUser = new Map<number, { user_id: number; nickname: string; problems: Set<number> }>();
  const setterAcc = new Map<
    number,
    { user_id: number; nickname: string; pairs: Set<string>; problems: Set<number> }
  >();

  for (const a of attempts) {
    const pMeta = problemSetterMap.get(a.problem_id);
    if (!pMeta) continue;

    if (a.outcome === 'send' || a.outcome === 'flash') {
      let userMap = firstCompletionByProblem.get(a.problem_id);
      if (!userMap) {
        userMap = new Map();
        firstCompletionByProblem.set(a.problem_id, userMap);
      }
      if (!userMap.has(a.user_id)) {
        userMap.set(a.user_id, {
          user_id: a.user_id,
          nickname: a.nickname,
          outcome: a.outcome,
          created_at: a.created_at,
        });
      }

      if (a.user_id !== pMeta.setter_id && !faByProblem.has(a.problem_id)) {
        faByProblem.set(a.problem_id, {
          user_id: a.user_id,
          nickname: a.nickname,
          created_at: a.created_at,
        });
      }

      if (inPeriod(a.created_at)) {
        let vol = volumeByUser.get(a.user_id);
        if (!vol) {
          vol = { user_id: a.user_id, nickname: a.nickname, problems: new Set() };
          volumeByUser.set(a.user_id, vol);
        }
        vol.problems.add(a.problem_id);
      }
    }

    if (a.user_id !== pMeta.setter_id && inPeriod(a.created_at)) {
      let sRow = setterAcc.get(pMeta.setter_id);
      if (!sRow) {
        sRow = {
          user_id: pMeta.setter_id,
          nickname: pMeta.setter_nickname,
          pairs: new Set(),
          problems: new Set(),
        };
        setterAcc.set(pMeta.setter_id, sRow);
      }
      sRow.pairs.add(`${a.problem_id}:${a.user_id}`);
      sRow.problems.add(a.problem_id);
    }
  }

  const scoreMap = new Map<number, ScoreRow>();
  for (const userMap of firstCompletionByProblem.values()) {
    const uniqueSenders = userMap.size;
    if (uniqueSenders < 1) continue;
    const basePoints = Math.round(1000 / uniqueSenders);

    for (const entry of userMap.values()) {
      if (!inPeriod(entry.created_at)) continue;
      const pts = entry.outcome === 'flash' ? Math.round(basePoints * 1.15) : basePoints;
      let row = scoreMap.get(entry.user_id);
      if (!row) {
        row = {
          user_id: entry.user_id,
          nickname: entry.nickname,
          score: 0,
          sends: 0,
          flashes: 0,
        };
        scoreMap.set(entry.user_id, row);
      }
      row.score += pts;
      row.sends += 1;
      if (entry.outcome === 'flash') {
        row.flashes += 1;
      }
    }
  }

  const faMap = new Map<number, FaRow>();
  for (const faEntry of faByProblem.values()) {
    if (!inPeriod(faEntry.created_at)) continue;
    let row = faMap.get(faEntry.user_id);
    if (!row) {
      row = { user_id: faEntry.user_id, nickname: faEntry.nickname, fa_count: 0 };
      faMap.set(faEntry.user_id, row);
    }
    row.fa_count += 1;
  }

  const byNick = (a: { nickname: string }, b: { nickname: string }) =>
    a.nickname.toLowerCase().localeCompare(b.nickname.toLowerCase());

  const score = Array.from(scoreMap.values()).sort(
    (a, b) => b.score - a.score || b.flashes - a.flashes || byNick(a, b)
  );

  const fa = Array.from(faMap.values()).sort((a, b) => b.fa_count - a.fa_count || byNick(a, b));

  const volume: VolumeRow[] = Array.from(volumeByUser.values())
    .map((v) => ({ user_id: v.user_id, nickname: v.nickname, sends: v.problems.size }))
    .sort((a, b) => b.sends - a.sends || byNick(a, b));

  const setter: SetterRow[] = Array.from(setterAcc.values())
    .map((s) => ({
      user_id: s.user_id,
      nickname: s.nickname,
      unique_climbers: s.pairs.size,
      problems_set: s.problems.size,
    }))
    .sort((a, b) => b.unique_climbers - a.unique_climbers || b.problems_set - a.problems_set || byNick(a, b));

  return { period, month, score, fa, volume, setter };
}

export function createWallLeaderboardRoutes(db: DatabaseSync): Hono<AppEnv> {
  const router = new Hono<AppEnv>();

  router.get('/:slug/leaderboard', (c) => {
    const slug = c.req.param('slug');
    const wall = db.prepare('SELECT id FROM walls WHERE slug = ?').get(slug) as
      | { id: number }
      | undefined;
    if (!wall) {
      return c.json({ error: 'Wall tidak ditemukan' }, 404);
    }

    const periodParam = c.req.query('period');
    let period: LeaderboardPeriod = 'month';
    if (periodParam !== undefined && periodParam !== '') {
      if (periodParam !== 'month' && periodParam !== 'all') {
        return c.json({ error: 'Parameter period harus month atau all' }, 400);
      }
      period = periodParam;
    }

    const monthParam = c.req.query('month');
    const month = monthParam !== undefined && monthParam !== ''
      ? monthParam
      : new Date().toISOString().slice(0, 7);

    if (!MONTH_RE.test(month)) {
      return c.json({ error: 'Format month harus YYYY-MM' }, 400);
    }

    return c.json(computeLeaderboards(db, wall.id, period, month), 200);
  });

  return router;
}
