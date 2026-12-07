import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import type { DatabaseSync } from 'node:sqlite';
import { openDatabase } from '../src/db/connection.js';
import { seedDefaults } from '../src/db/seed.js';
import { createApp } from '../src/app.js';
import {
  parseAndFilterDetections,
  parseHoldDetections,
  HoldDetectionError,
} from '../src/services/holdDetector.js';

describe('hold auto-detection parser and route', () => {
  it('parses markdown-fenced Gemini box_2d detections, deduplicates overlaps, and skips existing holds', () => {
    const raw = [
      '```json',
      JSON.stringify([
        { box_2d: [100, 200, 140, 240] }, // center (0.22, 0.12)
        { box_2d: [102, 201, 138, 239] }, // duplicate overlap of #1 -> dropped
        { box_2d: [500, 500, 560, 560] }, // matches existing hold -> skipped
        { box_2d: [800, 700, 860, 780] }, // valid unique hold
        { box_2d: [0, 0, 900, 900] }, // huge background box -> ignored
        { box_2d: [-10, 10, 50, 50] }, // out of bounds -> ignored
      ]),
      '```',
    ].join('\n');

    const { candidates, skippedExisting } = parseAndFilterDetections(raw, 1000, 1500, [
      { x: 0.53, y: 0.53, radius: 0.03 },
    ]);

    expect(skippedExisting).toBe(1);
    expect(candidates).toHaveLength(2);
    expect(candidates[0]).toMatchObject({ x: 0.22, y: 0.12 });
    expect(candidates[0]!.radius).toBeGreaterThanOrEqual(0.012);
    expect(candidates[0]!.radius).toBeLessThanOrEqual(0.08);
    expect(candidates[0]!.rx).toBeCloseTo(candidates[0]!.ry, 4);
    expect(candidates[1]).toMatchObject({ x: 0.74, y: 0.83 });
    expect(candidates[1]!.rx).toBeGreaterThan(candidates[1]!.ry);
  });

  it('recovers valid box_2d entries from truncated JSON and throws 502 when none exist', () => {
    const truncated = '```json\n[{"box_2d": [100, 200, 140, 240]}, {"box_2d": [300, 400, 350, 450]}, {"box_2d": [600';
    const res = parseAndFilterDetections(truncated, 1000, 1000);
    expect(res.candidates).toHaveLength(2);
    expect(res.candidates[0]).toMatchObject({ x: 0.22, y: 0.12 });

    expect(() => parseAndFilterDetections('not json at all', 1000, 1000)).toThrow(
      HoldDetectionError
    );
  });

  it('drops small bolt-hole/T-nut noise boxes and boxes outside the wall bounding region', () => {
    const raw = JSON.stringify([
      { box_2d: [100, 100, 400, 400] }, // large hold
      { box_2d: [200, 600, 260, 660] }, // normal hold (60x60)
      { box_2d: [300, 300, 308, 308] }, // 8x8 T-nut screw hole -> must be dropped (< 12)
      { box_2d: [960, 500, 995, 540] }, // bottom floor mat edge (y center > 0.965) -> must be dropped
    ]);
    const holds = parseHoldDetections(raw, { width: 1000, height: 1000 });
    expect(holds.length).toBe(2);
  });

  it('keeps a small hold nested inside or under a large volume instead of deduplicating it away', () => {
    const raw = JSON.stringify([
      { box_2d: [200, 200, 460, 460] }, // large red volume (260x260)
      { box_2d: [410, 300, 446, 336] }, // small yellow hold tucked under bottom edge (36x36)
      { box_2d: [206, 204, 456, 458] }, // near-identical duplicate of large volume -> dropped
    ]);
    const { candidates } = parseAndFilterDetections(raw, 1000, 1500);
    expect(candidates).toHaveLength(2);
    expect(candidates.some((c) => c.x > 0.3 && c.x < 0.34 && c.y > 0.41 && c.y < 0.45)).toBe(true);
  });

  it('does not skip a small detected hold just because a large existing volume covers its vicinity', () => {
    const raw = JSON.stringify([
      { box_2d: [410, 300, 446, 336] }, // small hold at (0.318, 0.428), radius ~0.019
    ]);
    const { candidates, skippedExisting } = parseAndFilterDetections(raw, 1000, 1000, [
      { x: 0.33, y: 0.38, radius: 0.08 }, // existing large volume nearby
    ]);
    expect(skippedExisting).toBe(0);
    expect(candidates).toHaveLength(1);
  });

  describe('POST /api/snapshots/:snapshotId/detect-holds', () => {
    let db: DatabaseSync;
    let tmpDir: string;
    let uploadDir: string;
    let publicDir: string;
    let snapshotId: number;

    beforeEach(() => {
      tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'kmp-detect-'));
      uploadDir = path.join(tmpDir, 'uploads');
      publicDir = path.join(tmpDir, 'public');
      fs.mkdirSync(uploadDir, { recursive: true });
      fs.mkdirSync(publicDir, { recursive: true });
      fs.writeFileSync(path.join(uploadDir, 'snap.webp'), Buffer.from('fake-webp'));

      db = openDatabase(':memory:');
      seedDefaults(db, { adminNickname: 'admin', adminPin: '1234' });
      const wall = db.prepare("SELECT id FROM walls WHERE slug = 'xwasi'").get() as { id: number };
      const res = db
        .prepare(
          `INSERT INTO wall_snapshots (wall_id, version, image_filename, width, height, is_active, note)
           VALUES (?, 1, 'snap.webp', 1536, 2048, 1, 'test')`
        )
        .run(wall.id);
      snapshotId = Number(res.lastInsertRowid);
    });

    afterEach(() => {
      db.close();
      fs.rmSync(tmpDir, { recursive: true, force: true });
    });

    async function login(app: ReturnType<typeof createApp>, nickname: string, pin: string) {
      const res = await app.request('/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ nickname, pin }),
      });
      return ((await res.json()) as { token: string }).token;
    }

    it('rejects non-admin with 403 and returns 503 when detector is not configured', async () => {
      const app = createApp({ db, uploadDir, publicDir });

      const regRes = await app.request('/api/auth/register', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ nickname: 'ClimberX', pin: '4321' }),
      });
      const climberToken = ((await regRes.json()) as { token: string }).token;

      const forbidden = await app.request(`/api/snapshots/${snapshotId}/detect-holds`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${climberToken}` },
      });
      expect(forbidden.status).toBe(403);

      const adminToken = await login(app, 'admin', '1234');
      const unconfigured = await app.request(`/api/snapshots/${snapshotId}/detect-holds`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${adminToken}` },
      });
      expect(unconfigured.status).toBe(503);
    });

    it('returns candidate holds from injected detector without mutating wall_holds DB', async () => {
      const app = createApp({
        db,
        uploadDir,
        publicDir,
        holdDetector: {
          url: 'http://127.0.0.1:20128/v1/chat/completions',
          apiKey: 'test-key',
          model: 'aistudio/gemini-3.8-flash',
          reasoningEffort: 'low',
        },
        detectHoldsFn: async () => ({
          candidates: [
            { x: 0.25, y: 0.3, radius: 0.024, rx: 0.03, ry: 0.018 },
            { x: 0.65, y: 0.7, radius: 0.045, rx: 0.05, ry: 0.035 },
          ],
          skippedExisting: 1,
          model: 'aistudio/gemini-3.8-flash',
        }),
      });

      const adminToken = await login(app, 'admin', '1234');
      const res = await app.request(`/api/snapshots/${snapshotId}/detect-holds`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${adminToken}` },
      });
      expect(res.status).toBe(200);
      const body = (await res.json()) as {
        candidates: Array<{ x: number; y: number; radius: number }>;
        skipped_existing: number;
        model: string;
      };
      expect(body.candidates).toHaveLength(2);
      expect(body.skipped_existing).toBe(1);
      expect(body.model).toBe('aistudio/gemini-3.8-flash');

      // Must NOT have inserted into wall_holds yet (staging review first)
      const count = db.prepare('SELECT COUNT(*) AS c FROM wall_holds').get() as { c: number };
      expect(count.c).toBe(0);
    });
  });
});
