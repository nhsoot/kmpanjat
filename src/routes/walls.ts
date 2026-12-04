import fs from 'node:fs';
import path from 'node:path';
import { Hono } from 'hono';
import type { DatabaseSync } from 'node:sqlite';
import { requireAdmin, type AppEnv } from '../middleware/auth.js';
import { saveWallPhoto, UploadRejectedError } from '../services/upload.js';

const SAFE_UPLOAD_FILENAME = /^[a-z0-9-]+\.webp$/;

export function createWallRoutes(db: DatabaseSync, uploadDir: string): Hono<AppEnv> {
  const router = new Hono<AppEnv>();

  router.get('/', (c) => {
    const walls = db
      .prepare('SELECT id, slug, name, description, created_at FROM walls ORDER BY id ASC')
      .all();
    return c.json({ walls }, 200);
  });

  router.get('/:slug', (c) => {
    const slug = c.req.param('slug');
    const wall = db
      .prepare('SELECT id, slug, name, description, created_at FROM walls WHERE slug = ?')
      .get(slug) as
      | { id: number; slug: string; name: string; description: string; created_at: string }
      | undefined;

    if (!wall) {
      return c.json({ error: 'Wall tidak ditemukan' }, 404);
    }

    const snapshotsRaw = db
      .prepare(
        `SELECT id, wall_id, version, image_filename, width, height, is_active, note, created_at
         FROM wall_snapshots
         WHERE wall_id = ?
         ORDER BY version DESC`
      )
      .all(wall.id) as Array<{
      id: number;
      wall_id: number;
      version: number;
      image_filename: string;
      width: number;
      height: number;
      is_active: number;
      note: string;
      created_at: string;
    }>;

    const snapshots = snapshotsRaw.map((s) => ({
      ...s,
      is_active: Boolean(s.is_active),
      image_url: `/uploads/${s.image_filename}`,
    }));

    const activeSnapshot = snapshots.find((s) => s.is_active) ?? null;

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

    const holds = activeSnapshot
      ? db
          .prepare(
            `SELECT id, snapshot_id, x, y, radius, rx, ry, status, led_index, created_at
             FROM wall_holds
             WHERE snapshot_id = ? AND status = 'active'
             ORDER BY id ASC`
          )
          .all(activeSnapshot.id)
      : [];

    return c.json(
      {
        wall,
        active_snapshot: activeSnapshot,
        snapshots,
        grades: grades.map((g) => ({ ...g, is_default: Boolean(g.is_default) })),
        holds,
      },
      200
    );
  });

  router.post('/:slug/snapshots', requireAdmin(db), async (c) => {
    const slug = c.req.param('slug');
    const wall = db.prepare('SELECT id, slug FROM walls WHERE slug = ?').get(slug) as
      | { id: number; slug: string }
      | undefined;

    if (!wall) {
      return c.json({ error: 'Wall tidak ditemukan' }, 404);
    }

    const body = await c.req.parseBody();
    const imageField = body['image'];
    if (!imageField || typeof imageField === 'string') {
      return c.json({ error: 'Field image wajib berupa file gambar' }, 400);
    }

    const arrayBuf = await imageField.arrayBuffer();
    const buffer = Buffer.from(arrayBuf);
    const note = typeof body['note'] === 'string' ? body['note'].trim().slice(0, 200) : '';

    let saved;
    try {
      saved = await saveWallPhoto({
        buffer,
        originalName: imageField.name || 'upload.jpg',
        wallId: wall.id,
        uploadDir,
      });
    } catch (err) {
      if (err instanceof UploadRejectedError) {
        return c.json({ error: err.message }, err.status);
      }
      throw err;
    }

    try {
      db.exec('BEGIN IMMEDIATE');
      const maxRow = db
        .prepare('SELECT COALESCE(MAX(version), 0) AS max_ver FROM wall_snapshots WHERE wall_id = ?')
        .get(wall.id) as { max_ver: number };
      const nextVersion = maxRow.max_ver + 1;

      db.prepare('UPDATE wall_snapshots SET is_active = 0 WHERE wall_id = ?').run(wall.id);
      const insertRes = db
        .prepare(
          `INSERT INTO wall_snapshots (wall_id, version, image_filename, width, height, is_active, note)
           VALUES (?, ?, ?, ?, ?, 1, ?)`
        )
        .run(wall.id, nextVersion, saved.filename, saved.width, saved.height, note);
      db.exec('COMMIT');

      const snapshot = db
        .prepare(
          `SELECT id, wall_id, version, image_filename, width, height, is_active, note, created_at
           FROM wall_snapshots WHERE id = ?`
        )
        .get(Number(insertRes.lastInsertRowid)) as Record<string, unknown>;

      return c.json(
        {
          snapshot: {
            ...snapshot,
            is_active: true,
            image_url: `/uploads/${saved.filename}`,
          },
        },
        201
      );
    } catch {
      try {
        db.exec('ROLLBACK');
      } catch {
        // ignore rollback error
      }
      fs.rmSync(saved.fullPath, { force: true });
      return c.json({ error: 'Gagal menyimpan snapshot ke database' }, 500);
    }
  });

  return router;
}

export function createUploadRoutes(uploadDir: string): Hono<AppEnv> {
  const router = new Hono<AppEnv>();
  const resolvedDir = path.resolve(uploadDir);

  router.get('/:filename', (c) => {
    const filename = c.req.param('filename');
    if (!SAFE_UPLOAD_FILENAME.test(filename)) {
      return c.json({ error: 'Nama file tidak valid' }, 400);
    }

    const fullPath = path.resolve(resolvedDir, filename);
    if (!fullPath.startsWith(resolvedDir + path.sep)) {
      return c.json({ error: 'Akses ditolak' }, 400);
    }

    if (!fs.existsSync(fullPath)) {
      return c.json({ error: 'File tidak ditemukan' }, 404);
    }

    const bytes = fs.readFileSync(fullPath);
    return new Response(bytes, {
      status: 200,
      headers: {
        'Content-Type': 'image/webp',
        'X-Content-Type-Options': 'nosniff',
        'Cache-Control': 'public, max-age=31536000, immutable',
      },
    });
  });

  return router;
}
