import { Hono } from 'hono';
import type { DatabaseSync } from 'node:sqlite';
import { z } from 'zod';
import { requireAdmin, type AppEnv } from '../middleware/auth.js';

const hexColorSchema = z.string().regex(/^#[0-9a-fA-F]{6}$/, 'Warna harus format hex #RRGGBB');

const createGradeSchema = z.object({
  label: z.string().transform((s) => s.trim()).refine((s) => s.length >= 1 && s.length <= 32, 'Label grade 1–32 karakter'),
  color: hexColorSchema,
  rank_order: z.number().int().min(0).max(1000),
});

const patchGradeSchema = z
  .object({
    label: z
      .string()
      .transform((s) => s.trim())
      .refine((s) => s.length >= 1 && s.length <= 32, 'Label grade 1–32 karakter')
      .optional(),
    color: hexColorSchema.optional(),
    rank_order: z.number().int().min(0).max(1000).optional(),
  })
  .refine((val) => Object.keys(val).length > 0, 'Minimal 1 field untuk diperbarui');

export function createWallGradeRoutes(db: DatabaseSync): Hono<AppEnv> {
  const router = new Hono<AppEnv>();

  router.get('/:slug/grades', (c) => {
    const slug = c.req.param('slug');
    const wall = db.prepare('SELECT id FROM walls WHERE slug = ?').get(slug) as
      | { id: number }
      | undefined;
    if (!wall) {
      return c.json({ error: 'Wall tidak ditemukan' }, 404);
    }

    const grades = db
      .prepare(
        `SELECT id, wall_id, label, color, rank_order, is_default
         FROM grades
         WHERE wall_id = ?
         ORDER BY rank_order ASC, id ASC`
      )
      .all(wall.id) as Array<{
      id: number;
      wall_id: number;
      label: string;
      color: string;
      rank_order: number;
      is_default: number;
    }>;

    return c.json(
      { grades: grades.map((g) => ({ ...g, is_default: Boolean(g.is_default) })) },
      200
    );
  });

  router.post('/:slug/grades', requireAdmin(db), async (c) => {
    const slug = c.req.param('slug');
    const wall = db.prepare('SELECT id FROM walls WHERE slug = ?').get(slug) as
      | { id: number }
      | undefined;
    if (!wall) {
      return c.json({ error: 'Wall tidak ditemukan' }, 404);
    }

    let body: unknown;
    try {
      body = await c.req.json();
    } catch {
      return c.json({ error: 'Body JSON tidak valid' }, 400);
    }

    const parsed = createGradeSchema.safeParse(body);
    if (!parsed.success) {
      return c.json({ error: parsed.error.issues[0]?.message ?? 'Data grade tidak valid' }, 400);
    }

    const duplicate = db
      .prepare('SELECT id FROM grades WHERE wall_id = ? AND lower(label) = lower(?)')
      .get(wall.id, parsed.data.label) as { id: number } | undefined;
    if (duplicate) {
      return c.json({ error: 'Nama grade sudah ada' }, 409);
    }

    const res = db
      .prepare(
        'INSERT INTO grades (wall_id, label, color, rank_order, is_default) VALUES (?, ?, ?, ?, 0)'
      )
      .run(wall.id, parsed.data.label, parsed.data.color, parsed.data.rank_order);

    const grade = db
      .prepare('SELECT id, wall_id, label, color, rank_order, is_default FROM grades WHERE id = ?')
      .get(Number(res.lastInsertRowid)) as {
      id: number;
      wall_id: number;
      label: string;
      color: string;
      rank_order: number;
      is_default: number;
    };

    return c.json({ grade: { ...grade, is_default: Boolean(grade.is_default) } }, 201);
  });

  return router;
}

export function createGradeRoutes(db: DatabaseSync): Hono<AppEnv> {
  const router = new Hono<AppEnv>();

  router.patch('/:gradeId', requireAdmin(db), async (c) => {
    const gradeId = Number(c.req.param('gradeId'));
    if (!Number.isInteger(gradeId) || gradeId <= 0) {
      return c.json({ error: 'gradeId tidak valid' }, 400);
    }

    const existing = db
      .prepare('SELECT id, wall_id, label, color, rank_order, is_default FROM grades WHERE id = ?')
      .get(gradeId) as
      | {
          id: number;
          wall_id: number;
          label: string;
          color: string;
          rank_order: number;
          is_default: number;
        }
      | undefined;

    if (!existing) {
      return c.json({ error: 'Grade tidak ditemukan' }, 404);
    }

    let body: unknown;
    try {
      body = await c.req.json();
    } catch {
      return c.json({ error: 'Body JSON tidak valid' }, 400);
    }

    const parsed = patchGradeSchema.safeParse(body);
    if (!parsed.success) {
      return c.json({ error: parsed.error.issues[0]?.message ?? 'Data update grade tidak valid' }, 400);
    }

    const nextLabel = parsed.data.label ?? existing.label;
    const nextColor = parsed.data.color ?? existing.color;
    const nextRank = parsed.data.rank_order ?? existing.rank_order;

    if (nextLabel.toLowerCase() !== existing.label.toLowerCase()) {
      const dup = db
        .prepare('SELECT id FROM grades WHERE wall_id = ? AND lower(label) = lower(?) AND id != ?')
        .get(existing.wall_id, nextLabel, gradeId);
      if (dup) {
        return c.json({ error: 'Nama grade sudah dipakai' }, 409);
      }
    }

    db.prepare('UPDATE grades SET label = ?, color = ?, rank_order = ? WHERE id = ?').run(
      nextLabel,
      nextColor,
      nextRank,
      gradeId
    );

    const updated = db
      .prepare('SELECT id, wall_id, label, color, rank_order, is_default FROM grades WHERE id = ?')
      .get(gradeId) as {
      id: number;
      wall_id: number;
      label: string;
      color: string;
      rank_order: number;
      is_default: number;
    };

    return c.json({ grade: { ...updated, is_default: Boolean(updated.is_default) } }, 200);
  });

  router.delete('/:gradeId', requireAdmin(db), (c) => {
    const gradeId = Number(c.req.param('gradeId'));
    if (!Number.isInteger(gradeId) || gradeId <= 0) {
      return c.json({ error: 'gradeId tidak valid' }, 400);
    }

    const existing = db
      .prepare('SELECT id, is_default FROM grades WHERE id = ?')
      .get(gradeId) as { id: number; is_default: number } | undefined;
    if (!existing) {
      return c.json({ error: 'Grade tidak ditemukan' }, 404);
    }
    if (existing.is_default === 1) {
      return c.json({ error: 'Grade default tidak bisa dihapus' }, 400);
    }

    const usage = db.prepare('SELECT COUNT(*) AS c FROM problems WHERE grade_id = ?').get(gradeId) as {
      c: number;
    };
    if (usage.c > 0) {
      return c.json({ error: 'Grade masih dipakai oleh jalur yang sudah dibuat' }, 400);
    }

    db.prepare('DELETE FROM grades WHERE id = ?').run(gradeId);
    return c.json({ ok: true }, 200);
  });

  return router;
}
