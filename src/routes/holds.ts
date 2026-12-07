import path from 'node:path';
import { Hono } from 'hono';
import type { DatabaseSync } from 'node:sqlite';
import { z } from 'zod';
import { requireAdmin, type AppEnv } from '../middleware/auth.js';
import {
  detectHoldsFromImage,
  HoldDetectionError,
  type DetectHoldsFn,
  type HoldDetectorConfig,
} from '../services/holdDetector.js';

export interface SnapshotHoldsRouteOptions {
  uploadDir?: string;
  holdDetector?: HoldDetectorConfig | null;
  detectHoldsFn?: DetectHoldsFn;
}

const holdItemSchema = z.object({
  x: z.number().min(0).max(1),
  y: z.number().min(0).max(1),
  radius: z.number().gt(0).max(0.25),
  rx: z.number().gt(0).max(0.25).nullable().optional(),
  ry: z.number().gt(0).max(0.25).nullable().optional(),
  led_index: z.number().int().min(0).nullable().optional(),
});

const patchHoldSchema = z
  .object({
    x: z.number().min(0).max(1).optional(),
    y: z.number().min(0).max(1).optional(),
    radius: z.number().gt(0).max(0.25).optional(),
    rx: z.number().gt(0).max(0.25).nullable().optional(),
    ry: z.number().gt(0).max(0.25).nullable().optional(),
    status: z.enum(['active', 'removed']).optional(),
    led_index: z.number().int().min(0).nullable().optional(),
  })
  .refine((val) => Object.keys(val).length > 0, 'Minimal 1 field untuk diperbarui');

const patchSnapshotSchema = z
  .object({
    panel_label: z.string().trim().min(1).max(40).optional(),
    panel_order: z.number().int().min(1).max(99).optional(),
    is_active: z.boolean().optional(),
    note: z.string().trim().max(200).optional(),
  })
  .refine((val) => Object.keys(val).length > 0, 'Minimal 1 field untuk diperbarui');

export function createSnapshotHoldsRoutes(
  db: DatabaseSync,
  options: SnapshotHoldsRouteOptions = {}
): Hono<AppEnv> {
  const router = new Hono<AppEnv>();

  router.patch('/:snapshotId', requireAdmin(db), async (c) => {
    const snapshotId = Number(c.req.param('snapshotId'));
    if (!Number.isInteger(snapshotId) || snapshotId <= 0) {
      return c.json({ error: 'snapshotId tidak valid' }, 400);
    }

    const existing = db
      .prepare(
        `SELECT id, wall_id, version, image_filename, width, height, is_active, note, panel_label, panel_order, created_at
         FROM wall_snapshots WHERE id = ?`
      )
      .get(snapshotId) as
      | {
          id: number;
          wall_id: number;
          version: number;
          image_filename: string;
          width: number;
          height: number;
          is_active: number;
          note: string;
          panel_label: string;
          panel_order: number;
          created_at: string;
        }
      | undefined;

    if (!existing) {
      return c.json({ error: 'Snapshot tidak ditemukan' }, 404);
    }

    let body: unknown;
    try {
      body = await c.req.json();
    } catch {
      return c.json({ error: 'Body JSON tidak valid' }, 400);
    }

    const parsed = patchSnapshotSchema.safeParse(body);
    if (!parsed.success) {
      return c.json(
        { error: parsed.error.issues[0]?.message ?? 'Data update snapshot tidak valid' },
        400
      );
    }

    const nextLabel = parsed.data.panel_label ?? existing.panel_label;
    const nextOrder = parsed.data.panel_order ?? existing.panel_order;
    const nextActive =
      parsed.data.is_active !== undefined ? (parsed.data.is_active ? 1 : 0) : existing.is_active;
    const nextNote = parsed.data.note ?? existing.note;

    db.exec('BEGIN IMMEDIATE');
    try {
      if (nextActive === 1) {
        db.prepare(
          `UPDATE wall_snapshots
           SET is_active = 0
           WHERE wall_id = ? AND lower(panel_label) = lower(?) AND id != ?`
        ).run(existing.wall_id, nextLabel, snapshotId);
      }
      db.prepare(
        `UPDATE wall_snapshots
         SET panel_label = ?, panel_order = ?, is_active = ?, note = ?
         WHERE id = ?`
      ).run(nextLabel, nextOrder, nextActive, nextNote, snapshotId);
      db.exec('COMMIT');
    } catch (err) {
      try {
        db.exec('ROLLBACK');
      } catch {
        // ignore rollback error
      }
      throw err;
    }

    const row = db
      .prepare(
        `SELECT id, wall_id, version, image_filename, width, height, is_active, note, panel_label, panel_order, created_at
         FROM wall_snapshots WHERE id = ?`
      )
      .get(snapshotId) as {
      id: number;
      wall_id: number;
      version: number;
      image_filename: string;
      width: number;
      height: number;
      is_active: number;
      note: string;
      panel_label: string;
      panel_order: number;
      created_at: string;
    };

    return c.json(
      {
        snapshot: {
          ...row,
          is_active: Boolean(row.is_active),
          image_url: `/uploads/${row.image_filename}`,
        },
      },
      200
    );
  });

  router.get('/:snapshotId/holds', (c) => {
    const snapshotId = Number(c.req.param('snapshotId'));
    if (!Number.isInteger(snapshotId) || snapshotId <= 0) {
      return c.json({ error: 'snapshotId tidak valid' }, 400);
    }

    const snapshot = db.prepare('SELECT id FROM wall_snapshots WHERE id = ?').get(snapshotId) as
      | { id: number }
      | undefined;
    if (!snapshot) {
      return c.json({ error: 'Snapshot tidak ditemukan' }, 404);
    }

    const holds = db
      .prepare(
        `SELECT id, snapshot_id, x, y, radius, rx, ry, status, led_index, created_at
         FROM wall_holds
         WHERE snapshot_id = ?
         ORDER BY id ASC`
      )
      .all(snapshotId);

    return c.json({ holds }, 200);
  });

  router.post('/:snapshotId/holds', requireAdmin(db), async (c) => {
    const snapshotId = Number(c.req.param('snapshotId'));
    if (!Number.isInteger(snapshotId) || snapshotId <= 0) {
      return c.json({ error: 'snapshotId tidak valid' }, 400);
    }

    const snapshot = db.prepare('SELECT id FROM wall_snapshots WHERE id = ?').get(snapshotId) as
      | { id: number }
      | undefined;
    if (!snapshot) {
      return c.json({ error: 'Snapshot tidak ditemukan' }, 404);
    }

    let body: unknown;
    try {
      body = await c.req.json();
    } catch {
      return c.json({ error: 'Body JSON tidak valid' }, 400);
    }

    const rawList =
      body && typeof body === 'object' && Array.isArray((body as { holds?: unknown }).holds)
        ? (body as { holds: unknown[] }).holds
        : [body];

    const parsed = z.array(holdItemSchema).min(1).max(500).safeParse(rawList);
    if (!parsed.success) {
      return c.json({ error: parsed.error.issues[0]?.message ?? 'Koordinat hold tidak valid' }, 400);
    }

    const insertedIds: number[] = [];
    const insertStmt = db.prepare(
      `INSERT INTO wall_holds (snapshot_id, x, y, radius, rx, ry, status, led_index)
       VALUES (?, ?, ?, ?, ?, ?, 'active', ?)`
    );

    try {
      db.exec('BEGIN IMMEDIATE');
      for (const item of parsed.data) {
        const res = insertStmt.run(
          snapshotId,
          item.x,
          item.y,
          item.radius,
          item.rx ?? null,
          item.ry ?? null,
          item.led_index ?? null
        );
        insertedIds.push(Number(res.lastInsertRowid));
      }
      db.exec('COMMIT');
    } catch (err) {
      try {
        db.exec('ROLLBACK');
      } catch {
        // ignore
      }
      throw err;
    }

    const placeholders = insertedIds.map(() => '?').join(', ');
    const holds = db
      .prepare(
        `SELECT id, snapshot_id, x, y, radius, rx, ry, status, led_index, created_at
         FROM wall_holds WHERE id IN (${placeholders}) ORDER BY id ASC`
      )
      .all(...insertedIds);

    return c.json({ holds }, 201);
  });

  router.delete('/:snapshotId/holds', requireAdmin(db), (c) => {
    const snapshotId = Number(c.req.param('snapshotId'));
    if (!Number.isInteger(snapshotId) || snapshotId <= 0) {
      return c.json({ error: 'snapshotId tidak valid' }, 400);
    }

    const snapshot = db.prepare('SELECT id FROM wall_snapshots WHERE id = ?').get(snapshotId) as
      | { id: number }
      | undefined;
    if (!snapshot) {
      return c.json({ error: 'Snapshot tidak ditemukan' }, 404);
    }

    const usedInProblems = db
      .prepare(
        `SELECT COUNT(*) AS count
         FROM problem_holds ph
         JOIN wall_holds wh ON wh.id = ph.hold_id
         WHERE wh.snapshot_id = ?`
      )
      .get(snapshotId) as { count: number };

    const usedInAttempts = db
      .prepare(
        `SELECT COUNT(*) AS count
         FROM attempts a
         JOIN wall_holds wh ON wh.id = a.fell_hold_id
         WHERE wh.snapshot_id = ?`
      )
      .get(snapshotId) as { count: number };

    if (usedInProblems.count > 0 || usedInAttempts.count > 0) {
      return c.json(
        {
          error:
            'Hold pada snapshot ini sudah dipakai oleh jalur/log percobaan. Gunakan Toggle Dilepas untuk menonaktifkan hold.',
        },
        409
      );
    }

    const res = db.prepare('DELETE FROM wall_holds WHERE snapshot_id = ?').run(snapshotId);
    return c.json({ ok: true, deleted: Number(res.changes) }, 200);
  });

  router.post('/:snapshotId/detect-holds', requireAdmin(db), async (c) => {
    const snapshotId = Number(c.req.param('snapshotId'));
    if (!Number.isInteger(snapshotId) || snapshotId <= 0) {
      return c.json({ error: 'snapshotId tidak valid' }, 400);
    }

    const snapshot = db
      .prepare('SELECT id, image_filename, width, height FROM wall_snapshots WHERE id = ?')
      .get(snapshotId) as
      | { id: number; image_filename: string; width: number; height: number }
      | undefined;

    if (!snapshot) {
      return c.json({ error: 'Snapshot tidak ditemukan' }, 404);
    }

    const detectorConfig = options.holdDetector ?? null;
    if (!detectorConfig || !options.uploadDir) {
      throw new HoldDetectionError(
        503,
        'Auto-deteksi hold belum dikonfigurasi di server (HOLD_DETECTOR_URL kosong)'
      );
    }

    const existingHolds = db
      .prepare(
        `SELECT x, y, radius FROM wall_holds WHERE snapshot_id = ? AND status = 'active'`
      )
      .all(snapshotId) as Array<{ x: number; y: number; radius: number }>;

    const detectFn = options.detectHoldsFn ?? detectHoldsFromImage;
    const result = await detectFn({
      imagePath: path.join(options.uploadDir, snapshot.image_filename),
      uploadDir: options.uploadDir,
      width: snapshot.width,
      height: snapshot.height,
      existingHolds,
      config: detectorConfig,
    });

    return c.json(
      {
        candidates: result.candidates,
        skipped_existing: result.skippedExisting,
        model: result.model,
      },
      200
    );
  });

  return router;
}

export function createHoldRoutes(db: DatabaseSync): Hono<AppEnv> {
  const router = new Hono<AppEnv>();

  router.patch('/:holdId', requireAdmin(db), async (c) => {
    const holdId = Number(c.req.param('holdId'));
    if (!Number.isInteger(holdId) || holdId <= 0) {
      return c.json({ error: 'holdId tidak valid' }, 400);
    }

    const existing = db
      .prepare('SELECT id, x, y, radius, rx, ry, status, led_index FROM wall_holds WHERE id = ?')
      .get(holdId) as
      | {
          id: number;
          x: number;
          y: number;
          radius: number;
          rx: number | null;
          ry: number | null;
          status: string;
          led_index: number | null;
        }
      | undefined;

    if (!existing) {
      return c.json({ error: 'Hold tidak ditemukan' }, 404);
    }

    let body: unknown;
    try {
      body = await c.req.json();
    } catch {
      return c.json({ error: 'Body JSON tidak valid' }, 400);
    }

    const parsed = patchHoldSchema.safeParse(body);
    if (!parsed.success) {
      return c.json({ error: parsed.error.issues[0]?.message ?? 'Data update hold tidak valid' }, 400);
    }

    const nextX = parsed.data.x ?? existing.x;
    const nextY = parsed.data.y ?? existing.y;
    const nextRadius = parsed.data.radius ?? existing.radius;
    const nextRx = parsed.data.rx !== undefined ? parsed.data.rx : existing.rx;
    const nextRy = parsed.data.ry !== undefined ? parsed.data.ry : existing.ry;
    const nextStatus = parsed.data.status ?? existing.status;
    const nextLed =
      parsed.data.led_index !== undefined ? parsed.data.led_index : existing.led_index;

    db.prepare(
      'UPDATE wall_holds SET x = ?, y = ?, radius = ?, rx = ?, ry = ?, status = ?, led_index = ? WHERE id = ?'
    ).run(nextX, nextY, nextRadius, nextRx, nextRy, nextStatus, nextLed, holdId);

    const hold = db
      .prepare(
        'SELECT id, snapshot_id, x, y, radius, rx, ry, status, led_index, created_at FROM wall_holds WHERE id = ?'
      )
      .get(holdId);

    return c.json({ hold }, 200);
  });

  router.delete('/:holdId', requireAdmin(db), (c) => {
    const holdId = Number(c.req.param('holdId'));
    if (!Number.isInteger(holdId) || holdId <= 0) {
      return c.json({ error: 'holdId tidak valid' }, 400);
    }

    const existing = db.prepare('SELECT id FROM wall_holds WHERE id = ?').get(holdId) as
      | { id: number }
      | undefined;
    if (!existing) {
      return c.json({ error: 'Hold tidak ditemukan' }, 404);
    }

    const usedInProblems = db
      .prepare('SELECT COUNT(*) AS count FROM problem_holds WHERE hold_id = ?')
      .get(holdId) as { count: number };
    const usedInAttempts = db
      .prepare('SELECT COUNT(*) AS count FROM attempts WHERE fell_hold_id = ?')
      .get(holdId) as { count: number };

    if (usedInProblems.count > 0 || usedInAttempts.count > 0) {
      return c.json(
        {
          error:
            'Hold ini sudah dipakai oleh jalur atau log percobaan. Gunakan Tandai Dilepas sebagai gantinya.',
        },
        409
      );
    }

    db.prepare('DELETE FROM wall_holds WHERE id = ?').run(holdId);
    return c.json({ ok: true, id: holdId }, 200);
  });

  return router;
}
