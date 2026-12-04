import { Hono } from 'hono';
import type { DatabaseSync } from 'node:sqlite';
import { z } from 'zod';
import { requireAuth, type AppEnv } from '../middleware/auth.js';

const createAttemptSchema = z.object({
  outcome: z.enum(['try', 'send', 'flash']),
  fell_hold_id: z.number().int().positive().nullable().optional(),
  note: z
    .string()
    .transform((s) => s.trim().slice(0, 200))
    .optional()
    .default(''),
});

export function createProblemAttemptsRoutes(db: DatabaseSync): Hono<AppEnv> {
  const router = new Hono<AppEnv>();

  router.post('/:id/attempts', requireAuth(db), async (c) => {
    const problemId = Number(c.req.param('id'));
    if (!Number.isInteger(problemId) || problemId <= 0) {
      return c.json({ error: 'ID jalur tidak valid' }, 400);
    }

    const problem = db
      .prepare('SELECT id, setter_id, status FROM problems WHERE id = ?')
      .get(problemId) as { id: number; setter_id: number; status: string } | undefined;

    if (!problem) {
      return c.json({ error: 'Jalur tidak ditemukan' }, 404);
    }

    let body: unknown;
    try {
      body = await c.req.json();
    } catch {
      return c.json({ error: 'Body JSON tidak valid' }, 400);
    }

    const parsed = createAttemptSchema.safeParse(body);
    if (!parsed.success) {
      return c.json({ error: parsed.error.issues[0]?.message ?? 'Data percobaan tidak valid' }, 400);
    }

    const user = c.get('user')!;
    const { outcome, fell_hold_id, note } = parsed.data;

    if (outcome === 'flash') {
      const prior = db
        .prepare('SELECT COUNT(*) AS c FROM attempts WHERE problem_id = ? AND user_id = ?')
        .get(problemId, user.id) as { c: number };
      if (prior.c > 0) {
        return c.json({ error: 'Sudah pernah coba jalur ini — log sebagai Send aja!' }, 409);
      }
    }

    if (fell_hold_id !== undefined && fell_hold_id !== null) {
      const holdInProblem = db
        .prepare('SELECT 1 FROM problem_holds WHERE problem_id = ? AND hold_id = ?')
        .get(problemId, fell_hold_id);
      if (!holdInProblem) {
        return c.json({ error: 'fell_hold_id bukan bagian dari jalur ini' }, 400);
      }
    }

    const res = db
      .prepare(
        `INSERT INTO attempts (problem_id, user_id, outcome, fell_hold_id, note)
         VALUES (?, ?, ?, ?, ?)`
      )
      .run(problemId, user.id, outcome, outcome === 'try' ? (fell_hold_id ?? null) : null, note);

    const attemptId = Number(res.lastInsertRowid);
    const attempt = db
      .prepare(
        'SELECT id, problem_id, user_id, outcome, fell_hold_id, note, created_at FROM attempts WHERE id = ?'
      )
      .get(attemptId);

    let isFa = false;
    if (user.id !== problem.setter_id && (outcome === 'send' || outcome === 'flash')) {
      const earliest = db
        .prepare(
          `SELECT id
           FROM attempts
           WHERE problem_id = ?
             AND outcome IN ('send', 'flash')
             AND user_id != ?
           ORDER BY created_at ASC, id ASC
           LIMIT 1`
        )
        .get(problemId, problem.setter_id) as { id: number } | undefined;
      isFa = earliest?.id === attemptId;
    }

    return c.json({ attempt, is_fa: isFa, claimed_fa: isFa }, 201);
  });

  return router;
}

export function createWallFeedRoutes(db: DatabaseSync): Hono<AppEnv> {
  const router = new Hono<AppEnv>();

  router.get('/:slug/feed', (c) => {
    const slug = c.req.param('slug');
    const wall = db.prepare('SELECT id FROM walls WHERE slug = ?').get(slug) as
      | { id: number }
      | undefined;
    if (!wall) {
      return c.json({ error: 'Wall tidak ditemukan' }, 404);
    }

    const limitRaw = Number(c.req.query('limit') ?? '30');
    const limit = Number.isInteger(limitRaw) ? Math.min(Math.max(limitRaw, 1), 100) : 30;

    const rows = db
      .prepare(
        `SELECT
           a.id,
           a.problem_id,
           p.name AS problem_name,
           g.label AS grade_label,
           g.color AS grade_color,
           a.user_id,
           u.nickname,
           a.outcome,
           a.fell_hold_id,
           a.note,
           a.created_at,
           CASE
             WHEN a.outcome IN ('send', 'flash')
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
             THEN 1 ELSE 0
           END AS is_fa
         FROM attempts a
         JOIN problems p ON p.id = a.problem_id
         JOIN grades g ON g.id = p.grade_id
         JOIN users u ON u.id = a.user_id
         WHERE p.wall_id = ?
         ORDER BY a.created_at DESC, a.id DESC
         LIMIT ?`
      )
      .all(wall.id, limit) as Array<{
      id: number;
      problem_id: number;
      problem_name: string;
      grade_label: string;
      grade_color: string;
      user_id: number;
      nickname: string;
      outcome: 'try' | 'send' | 'flash';
      fell_hold_id: number | null;
      note: string;
      created_at: string;
      is_fa: number;
    }>;

    const feed = rows.map((r) => ({
      ...r,
      is_fa: Boolean(r.is_fa),
    }));

    return c.json({ feed }, 200);
  });

  return router;
}
