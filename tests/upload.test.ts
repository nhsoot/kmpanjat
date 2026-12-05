import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { Hono } from 'hono';
import sharp from 'sharp';
import type { DatabaseSync } from 'node:sqlite';
import { openDatabase } from '../src/db/connection.js';
import { seedDefaults } from '../src/db/seed.js';
import { createAuthRoutes } from '../src/routes/auth.js';
import { createSnapshotHoldsRoutes } from '../src/routes/holds.js';
import { createWallRoutes, createUploadRoutes } from '../src/routes/walls.js';
import { saveWallPhoto, UploadRejectedError } from '../src/services/upload.js';

async function makePngBuffer(width = 64, height = 48): Promise<Buffer> {
  return sharp({
    create: {
      width,
      height,
      channels: 3,
      background: { r: 34, g: 197, b: 94 },
    },
  })
    .png()
    .toBuffer();
}

async function makeJpegBuffer(width = 64, height = 48): Promise<Buffer> {
  return sharp({
    create: {
      width,
      height,
      channels: 3,
      background: { r: 56, g: 189, b: 248 },
    },
  })
    .jpeg()
    .toBuffer();
}

describe('hardened upload door and wall snapshot routes', () => {
  let db: DatabaseSync;
  let sandboxDir: string;
  let uploadDir: string;
  let app: Hono;
  let adminToken: string;
  let climberToken: string;

  beforeEach(async () => {
    sandboxDir = fs.mkdtempSync(path.join(os.tmpdir(), 'kmp-up-'));
    uploadDir = path.join(sandboxDir, 'uploads');
    fs.mkdirSync(uploadDir, { recursive: true });
    db = openDatabase(':memory:');
    seedDefaults(db, { adminNickname: 'admin', adminPin: '1234' });
    app = new Hono();
    app.route('/api/auth', createAuthRoutes(db));
    app.route('/api/walls', createWallRoutes(db, uploadDir));
    app.route('/api/snapshots', createSnapshotHoldsRoutes(db));
    app.route('/uploads', createUploadRoutes(uploadDir));

    const adminLogin = await app.request('/api/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ nickname: 'admin', pin: '1234' }),
    });
    adminToken = ((await adminLogin.json()) as { token: string }).token;

    const climberReg = await app.request('/api/auth/register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ nickname: 'Climber1', pin: '1111' }),
    });
    climberToken = ((await climberReg.json()) as { token: string }).token;
  });

  afterEach(() => {
    db.close();
    fs.rmSync(sandboxDir, { recursive: true, force: true });
  });

  it('saves valid PNG and JPEG as sanitized WebP without preserving original filename', async () => {
    const png = await makePngBuffer(80, 60);
    const resPng = await saveWallPhoto({
      buffer: png,
      originalName: 'my-secret-photo.png',
      wallId: 1,
      uploadDir,
    });
    expect(resPng.filename).toMatch(/^wall-\d+-\d+-[a-f0-9]{8}\.webp$/);
    expect(resPng.filename).not.toContain('my-secret-photo');
    expect(resPng.width).toBe(80);
    expect(resPng.height).toBe(60);

    const diskBytes = fs.readFileSync(path.join(uploadDir, resPng.filename));
    expect(diskBytes.subarray(0, 4).toString('ascii')).toBe('RIFF');
    expect(diskBytes.subarray(8, 12).toString('ascii')).toBe('WEBP');

    const jpg = await makeJpegBuffer(100, 50);
    const resJpg = await saveWallPhoto({
      buffer: jpg,
      originalName: 'WallPhoto.JPEG',
      wallId: 1,
      uploadDir,
    });
    expect(resJpg.filename).toMatch(/^wall-\d+-\d+-[a-f0-9]{8}\.webp$/);
    expect(fs.existsSync(path.join(uploadDir, resJpg.filename))).toBe(true);
  });

  it('rejects bad extensions and leaves uploadDir empty', async () => {
    const png = await makePngBuffer();
    for (const badName of ['evil.svg', 'foo.jpg.exe', 'noext']) {
      await expect(
        saveWallPhoto({ buffer: png, originalName: badName, wallId: 1, uploadDir })
      ).rejects.toBeInstanceOf(UploadRejectedError);
    }
    expect(fs.readdirSync(uploadDir)).toHaveLength(0);
  });

  it('rejects magic-byte content mismatch and leaves uploadDir empty', async () => {
    const plain = Buffer.from('not really a png image');
    await expect(
      saveWallPhoto({ buffer: plain, originalName: 'fake.png', wallId: 1, uploadDir })
    ).rejects.toBeInstanceOf(UploadRejectedError);

    const jpgBytes = await makeJpegBuffer();
    await expect(
      saveWallPhoto({ buffer: jpgBytes, originalName: 'disguised.png', wallId: 1, uploadDir })
    ).rejects.toBeInstanceOf(UploadRejectedError);

    expect(fs.readdirSync(uploadDir)).toHaveLength(0);
  });

  it('rejects empty buffer and oversized upload', async () => {
    await expect(
      saveWallPhoto({ buffer: Buffer.alloc(0), originalName: 'empty.png', wallId: 1, uploadDir })
    ).rejects.toBeInstanceOf(UploadRejectedError);

    const png = await makePngBuffer();
    await expect(
      saveWallPhoto({ buffer: png, originalName: 'big.png', wallId: 1, uploadDir, maxBytes: 100 })
    ).rejects.toBeInstanceOf(UploadRejectedError);

    expect(fs.readdirSync(uploadDir)).toHaveLength(0);
  });

  it('prevents path traversal names from escaping uploadDir', async () => {
    const png = await makePngBuffer();
    const parentBefore = fs.readdirSync(path.dirname(uploadDir));
    for (const tricky of ['../../etc/passwd.png', '..\\..\\x.png']) {
      try {
        const saved = await saveWallPhoto({ buffer: png, originalName: tricky, wallId: 1, uploadDir });
        expect(path.dirname(saved.fullPath)).toBe(path.resolve(uploadDir));
      } catch (err) {
        expect(err).toBeInstanceOf(UploadRejectedError);
      }
    }
    const parentAfter = fs.readdirSync(path.dirname(uploadDir));
    expect(parentAfter).toEqual(parentBefore);
  });

  it('rolls back orphan .webp file when DB insert fails during snapshot upload', async () => {
    db.exec(`
      CREATE TRIGGER fail_snapshot_insert BEFORE INSERT ON wall_snapshots
      BEGIN
        SELECT RAISE(ABORT, 'simulated db insert error');
      END;
    `);

    const png = await makePngBuffer();
    const form = new FormData();
    form.append('image', new Blob([new Uint8Array(png)], { type: 'image/png' }), 'wall.png');
    form.append('note', 'should rollback');

    const res = await app.request('/api/walls/xwasi/snapshots', {
      method: 'POST',
      headers: { Authorization: `Bearer ${adminToken}` },
      body: form,
    });
    expect(res.status).toBe(500);
    expect(fs.readdirSync(uploadDir)).toHaveLength(0);
  });

  it('serves /uploads/:filename with hardened headers and rejects invalid names', async () => {
    const png = await makePngBuffer();
    const saved = await saveWallPhoto({
      buffer: png,
      originalName: 'wall.png',
      wallId: 1,
      uploadDir,
    });

    const ok = await app.request(`/uploads/${saved.filename}`);
    expect(ok.status).toBe(200);
    expect(ok.headers.get('content-type')).toBe('image/webp');
    expect(ok.headers.get('x-content-type-options')).toBe('nosniff');
    expect(ok.headers.get('cache-control')).toBe('public, max-age=31536000, immutable');

    const badTraversal = await app.request('/uploads/..%2Fkmpanjat.db');
    expect([400, 404]).toContain(badTraversal.status);

    const badExt = await app.request('/uploads/a.png');
    expect([400, 404]).toContain(badExt.status);
  });

  it('rejects non-admin snapshot upload with 403', async () => {
    const png = await makePngBuffer();
    const form = new FormData();
    form.append('image', new Blob([new Uint8Array(png)], { type: 'image/png' }), 'wall.png');

    const res = await app.request('/api/walls/xwasi/snapshots', {
      method: 'POST',
      headers: { Authorization: `Bearer ${climberToken}` },
      body: form,
    });
    expect(res.status).toBe(403);
    expect(fs.readdirSync(uploadDir)).toHaveLength(0);
  });

  it('deactivates v1 snapshot when uploading v2 while keeping v1 row and file intact', async () => {
    const png1 = await makePngBuffer(64, 64);
    const form1 = new FormData();
    form1.append('image', new Blob([new Uint8Array(png1)], { type: 'image/png' }), 'v1.png');
    form1.append('note', 'Reset Nov');

    const r1 = await app.request('/api/walls/xwasi/snapshots', {
      method: 'POST',
      headers: { Authorization: `Bearer ${adminToken}` },
      body: form1,
    });
    expect(r1.status).toBe(201);
    const s1 = ((await r1.json()) as { snapshot: { id: number; version: number; image_filename: string } })
      .snapshot;

    const png2 = await makePngBuffer(80, 60);
    const form2 = new FormData();
    form2.append('image', new Blob([new Uint8Array(png2)], { type: 'image/png' }), 'v2.png');
    form2.append('note', 'Reset Des');

    const r2 = await app.request('/api/walls/xwasi/snapshots', {
      method: 'POST',
      headers: { Authorization: `Bearer ${adminToken}` },
      body: form2,
    });
    expect(r2.status).toBe(201);
    const s2 = ((await r2.json()) as { snapshot: { id: number; version: number; image_filename: string } })
      .snapshot;

    expect(s1.version).toBe(1);
    expect(s2.version).toBe(2);

    const rows = db
      .prepare('SELECT version, is_active, image_filename FROM wall_snapshots ORDER BY version ASC')
      .all() as Array<{ version: number; is_active: number; image_filename: string }>;
    expect(rows).toEqual([
      { version: 1, is_active: 0, image_filename: s1.image_filename },
      { version: 2, is_active: 1, image_filename: s2.image_filename },
    ]);
    expect(fs.existsSync(path.join(uploadDir, s1.image_filename))).toBe(true);
    expect(fs.existsSync(path.join(uploadDir, s2.image_filename))).toBe(true);
  });

  it('keeps distinct panel_label snapshots active simultaneously and allows admin to patch panel_label/is_active', async () => {
    const png1 = await makePngBuffer(64, 64);
    const f1 = new FormData();
    f1.append('image', new Blob([new Uint8Array(png1)], { type: 'image/png' }), 'p1.png');
    f1.append('panel_label', 'Papan 1');
    f1.append('panel_order', '1');
    const r1 = await app.request('/api/walls/xwasi/snapshots', {
      method: 'POST',
      headers: { Authorization: `Bearer ${adminToken}` },
      body: f1,
    });
    expect(r1.status).toBe(201);
    const s1 = ((await r1.json()) as { snapshot: { id: number; panel_label: string } }).snapshot;
    expect(s1.panel_label).toBe('Papan 1');

    const png2 = await makePngBuffer(64, 64);
    const f2 = new FormData();
    f2.append('image', new Blob([new Uint8Array(png2)], { type: 'image/png' }), 'corner.png');
    f2.append('panel_label', 'Corner');
    f2.append('panel_order', '2');
    const r2 = await app.request('/api/walls/xwasi/snapshots', {
      method: 'POST',
      headers: { Authorization: `Bearer ${adminToken}` },
      body: f2,
    });
    expect(r2.status).toBe(201);
    const s2 = ((await r2.json()) as { snapshot: { id: number; panel_label: string } }).snapshot;

    const wallRes = await app.request('/api/walls/xwasi');
    expect(wallRes.status).toBe(200);
    const wallBody = (await wallRes.json()) as {
      active_snapshots: Array<{ id: number; panel_label: string; is_active: boolean }>;
    };
    expect(wallBody.active_snapshots.map((s) => s.panel_label)).toEqual(['Papan 1', 'Corner']);

    const png3 = await makePngBuffer(64, 64);
    const f3 = new FormData();
    f3.append('image', new Blob([new Uint8Array(png3)], { type: 'image/png' }), 'p1-v3.png');
    f3.append('panel_label', 'Papan 1');
    f3.append('panel_order', '1');
    const r3 = await app.request('/api/walls/xwasi/snapshots', {
      method: 'POST',
      headers: { Authorization: `Bearer ${adminToken}` },
      body: f3,
    });
    expect(r3.status).toBe(201);
    const s3 = ((await r3.json()) as { snapshot: { id: number; is_active: boolean } }).snapshot;
    expect(s3.is_active).toBe(true);

    const patchS1 = await app.request(`/api/snapshots/${s1.id}`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({ panel_label: 'Papan 1', panel_order: 1, is_active: true }),
    });
    expect(patchS1.status).toBe(200);
    const patchedS1 = (
      (await patchS1.json()) as { snapshot: { id: number; is_active: boolean; panel_label: string } }
    ).snapshot;
    expect(patchedS1.is_active).toBe(true);

    const wallAfterReactivate = (await (await app.request('/api/walls/xwasi')).json()) as {
      active_snapshots: Array<{ id: number; panel_label: string; is_active: boolean }>;
    };
    const activePapan1 = wallAfterReactivate.active_snapshots.filter(
      (s) => s.panel_label === 'Papan 1'
    );
    expect(activePapan1.map((s) => s.id)).toEqual([s1.id]);

    const patchS2 = await app.request(`/api/snapshots/${s2.id}`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({ panel_label: 'Papan 3', panel_order: 3 }),
    });
    expect(patchS2.status).toBe(200);

    const wallAfterRename = (await (await app.request('/api/walls/xwasi')).json()) as {
      active_snapshots: Array<{ id: number; panel_label: string; is_active: boolean }>;
    };
    expect(wallAfterRename.active_snapshots.map((s) => s.panel_label)).toEqual([
      'Papan 1',
      'Papan 3',
    ]);
  });
});
