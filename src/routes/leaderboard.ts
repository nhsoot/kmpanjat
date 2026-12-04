import { Hono } from 'hono';
import type { DatabaseSync } from 'node:sqlite';
import type { AppEnv } from '../middleware/auth.js';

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

    const periodParam = c.req.query('period') ?? 'week';
    const period = periodParam === 'month' || periodParam === 'all' ? periodParam : 'week';

    let cutoffIso: string | null = null;
    if (period === 'week') {
      cutoffIso = new Date(Date.now() - 7 * 86400 * 1000).toISOString();
    } else if (period === 'month') {
      cutoffIso = new Date(Date.now() - 30 * 86400 * 1000).toISOString();
    }

    const attemptDateClause = cutoffIso ? 'AND a.created_at >= ?' : '';
    const problemDateClause = cutoffIso ? 'AND p.created_at >= ?' : '';
    const faDateClause = cutoffIso ? 'AND fa.created_at >= ?' : '';

    const params: Array<string | number> = [wall.id];
    if (cutoffIso) params.push(cutoffIso); // attempt_stats
    params.push(wall.id);
    if (cutoffIso) params.push(cutoffIso); // set_stats
    params.push(wall.id);
    if (cutoffIso) params.push(cutoffIso); // fa_stats

    const rows = db
      .prepare(
        `WITH attempt_stats AS (
           SELECT
             a.user_id,
             COUNT(DISTINCT CASE WHEN a.outcome IN ('send', 'flash') THEN a.problem_id END) AS sends,
             COUNT(DISTINCT CASE WHEN a.outcome = 'flash' THEN a.problem_id END) AS flashes,
             COUNT(CASE WHEN a.outcome = 'try' THEN 1 END) AS tries
           FROM attempts a
           JOIN problems p ON p.id = a.problem_id
           WHERE p.wall_id = ? ${attemptDateClause}
           GROUP BY a.user_id
         ),
         set_stats AS (
           SELECT
             p.setter_id AS user_id,
             COUNT(*) AS problems_set
           FROM problems p
           WHERE p.wall_id = ? ${problemDateClause}
           GROUP BY p.setter_id
         ),
         fa_attempts AS (
           SELECT a.user_id, a.created_at
           FROM attempts a
           JOIN problems p ON p.id = a.problem_id
           WHERE p.wall_id = ?
             AND a.outcome IN ('send', 'flash')
             AND a.user_id != p.setter_id
             AND a.id = (
               SELECT a2.id
               FROM attempts a2
               WHERE a2.problem_id = p.id
                 AND a2.outcome IN ('send', 'flash')
                 AND a2.user_id != p.setter_id
               ORDER BY a2.created_at ASC, a2.id ASC
               LIMIT 1
             )
         ),
         fa_stats AS (
           SELECT fa.user_id, COUNT(*) AS fa_count
           FROM fa_attempts fa
           WHERE 1 = 1 ${faDateClause}
           GROUP BY fa.user_id
         )
         SELECT
           u.id AS user_id,
           u.nickname,
           COALESCE(ast.sends, 0) AS sends,
           COALESCE(ast.flashes, 0) AS flashes,
           COALESCE(ast.tries, 0) AS tries,
           COALESCE(fst.fa_count, 0) AS fa_count,
           COALESCE(sst.problems_set, 0) AS problems_set
         FROM users u
         LEFT JOIN attempt_stats ast ON ast.user_id = u.id
         LEFT JOIN set_stats sst ON sst.user_id = u.id
         LEFT JOIN fa_stats fst ON fst.user_id = u.id
         WHERE COALESCE(ast.sends, 0) > 0
            OR COALESCE(ast.flashes, 0) > 0
            OR COALESCE(ast.tries, 0) > 0
            OR COALESCE(fst.fa_count, 0) > 0
            OR COALESCE(sst.problems_set, 0) > 0
         ORDER BY sends DESC, flashes DESC, fa_count DESC, problems_set DESC, lower(u.nickname) ASC`
      )
      .all(...params) as Array<{
      user_id: number;
      nickname: string;
      sends: number;
      flashes: number;
      tries: number;
      fa_count: number;
      problems_set: number;
    }>;

    return c.json({ period, leaderboard: rows }, 200);
  });

  return router;
}
