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
import { createWallRoutes } from '../src/routes/walls.js';
import { createSnapshotHoldsRoutes, createHoldRoutes } from '../src/routes/holds.js';
import { createWallGradeRoutes, createGradeRoutes } from '../src/routes/grades.js';

describe('wall holds catalog and custom grades routes', () => {
  let db: DatabaseSync;
  let uploadDir: string;
  let app: Hono;
  let adminToken: string;
  let climberToken: string;
  let snapshotId: number;

  beforeEach(async () => {
    uploadDir = fs.mkdtempSync(path.join(os.tmpdir(), 'kmp-hg-'));
    db = openDatabase(':memory:');
    seedDefaults(db, { adminNickname: 'admin', adminPin: '1234' });
    app = new Hono();
    app.route('/api/auth', createAuthRoutes(db));
    app.route('/api/walls', createWallRoutes(db, uploadDir));
    app.route('/api/walls', createWallGradeRoutes(db));
    app.route('/api/snapshots', createSnapshotHoldsRoutes(db));
    app.route('/api/holds', createHoldRoutes(db));
    app.route('/api/grades', createGradeRoutes(db));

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

    const png = await sharp({
      create: { width: 100, height: 100, channels: 3, background: { r: 10, g: 20, b: 30 } },
    })
      .png()
      .toBuffer();
    const form = new FormData();
    form.append('image', new Blob([new Uint8Array(png)], { type: 'image/png' }), 'wall.png');
    const snapRes = await app.request('/api/walls/xwasi/snapshots', {
      method: 'POST',
      headers: { Authorization: `Bearer ${adminToken}` },
      body: form,
    });
    snapshotId = ((await snapRes.json()) as { snapshot: { id: number } }).snapshot.id;
  });

  afterEach(() => {
    db.close();
    fs.rmSync(uploadDir, { recursive: true, force: true });
  });

  it('allows admin to add single and batch holds with normalized coordinates', async () => {
    const single = await app.request(`/api/snapshots/${snapshotId}/holds`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({ x: 0.25, y: 0.75, radius: 0.03 }),
    });
    expect(single.status).toBe(201);
    const singleBody = (await single.json()) as { holds: Array<{ id: number; x: number; status: string }> };
    expect(singleBody.holds).toHaveLength(1);
    expect(singleBody.holds[0]?.status).toBe('active');

    const batch = await app.request(`/api/snapshots/${snapshotId}/holds`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({
        holds: [
          { x: 0.5, y: 0.5, radius: 0.025, rx: 0.04, ry: 0.015 },
          { x: 0.8, y: 0.2, radius: 0.04 },
        ],
      }),
    });
    expect(batch.status).toBe(201);
    const batchBody = (await batch.json()) as {
      holds: Array<{ id: number; rx: number | null; ry: number | null }>;
    };
    expect(batchBody.holds).toHaveLength(2);
    expect(batchBody.holds[0]?.rx).toBeCloseTo(0.04);
    expect(batchBody.holds[0]?.ry).toBeCloseTo(0.015);
    expect(batchBody.holds[1]?.rx).toBeNull();
  });

  it('allows admin to delete unused snapshot holds and refuses with 409 when referenced by a problem', async () => {
    const addRes = await app.request(`/api/snapshots/${snapshotId}/holds`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({ x: 0.25, y: 0.75, radius: 0.03 }),
    });
    const holdId = ((await addRes.json()) as { holds: Array<{ id: number }> }).holds[0]!.id;

    // Delete succeeds while unused
    const delOk = await app.request(`/api/snapshots/${snapshotId}/holds`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    expect(delOk.status).toBe(200);
    expect(((await delOk.json()) as { deleted: number }).deleted).toBe(1);

    // Re-add and reference from a problem -> DELETE must return 409
    const addRes2 = await app.request(`/api/snapshots/${snapshotId}/holds`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({ x: 0.25, y: 0.75, radius: 0.03 }),
    });
    const holdId2 = ((await addRes2.json()) as { holds: Array<{ id: number }> }).holds[0]!.id;
    const wall = db.prepare("SELECT id FROM walls WHERE slug = 'xwasi'").get() as { id: number };
    const grade = db.prepare('SELECT id FROM grades WHERE wall_id = ? LIMIT 1').get(wall.id) as {
      id: number;
    };
    const user = db.prepare('SELECT id FROM users LIMIT 1').get() as { id: number };
    const probRes = db
      .prepare(
        `INSERT INTO problems (wall_id, snapshot_id, setter_id, grade_id, name, mode)
         VALUES (?, ?, ?, ?, 'UsedRoute', 'normal')`
      )
      .run(wall.id, snapshotId, user.id, grade.id);
    db.prepare(`INSERT INTO problem_holds (problem_id, hold_id, role) VALUES (?, ?, 'start')`).run(
      Number(probRes.lastInsertRowid),
      holdId2
    );
    expect(holdId).toBeGreaterThan(0);

    const delBlocked = await app.request(`/api/snapshots/${snapshotId}/holds`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    expect(delBlocked.status).toBe(409);
  });

  it('rejects out-of-range hold coordinates with 400', async () => {
    for (const bad of [
      { x: 1.5, y: 0.5, radius: 0.03 },
      { x: 0.5, y: -0.1, radius: 0.03 },
      { x: 0.5, y: 0.5, radius: 0.5 },
    ]) {
      const res = await app.request(`/api/snapshots/${snapshotId}/holds`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${adminToken}`,
        },
        body: JSON.stringify(bad),
      });
      expect(res.status).toBe(400);
    }
  });

  it('allows admin to patch hold coordinates and toggle status', async () => {
    const createRes = await app.request(`/api/snapshots/${snapshotId}/holds`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({ x: 0.3, y: 0.4, radius: 0.03 }),
    });
    const holdId = ((await createRes.json()) as { holds: Array<{ id: number }> }).holds[0]!.id;

    const patch1 = await app.request(`/api/holds/${holdId}`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({ x: 0.35, status: 'removed' }),
    });
    expect(patch1.status).toBe(200);
    const body1 = (await patch1.json()) as { hold: { x: number; status: string } };
    expect(body1.hold.x).toBeCloseTo(0.35);
    expect(body1.hold.status).toBe('removed');

    const patch2 = await app.request(`/api/holds/${holdId}`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({ status: 'active' }),
    });
    expect(patch2.status).toBe(200);
    expect(((await patch2.json()) as { hold: { status: string } }).hold.status).toBe('active');
  });

  it('allows admin to delete a single unused hold and rejects non-admin/invalid/missing', async () => {
    const createRes = await app.request(`/api/snapshots/${snapshotId}/holds`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({ x: 0.4, y: 0.4, radius: 0.025 }),
    });
    const holdId = ((await createRes.json()) as { holds: Array<{ id: number }> }).holds[0]!.id;

    const forbidden = await app.request(`/api/holds/${holdId}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${climberToken}` },
    });
    expect(forbidden.status).toBe(403);

    const badId = await app.request('/api/holds/abc', {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    expect(badId.status).toBe(400);

    const delOk = await app.request(`/api/holds/${holdId}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    expect(delOk.status).toBe(200);
    expect(await delOk.json()).toEqual({ ok: true, id: holdId });

    const missing = await app.request(`/api/holds/${holdId}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    expect(missing.status).toBe(404);
  });

  it('refuses deleting a single hold with 409 when referenced by problem_holds or attempts', async () => {
    const createRes = await app.request(`/api/snapshots/${snapshotId}/holds`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({
        holds: [
          { x: 0.2, y: 0.2, radius: 0.025 },
          { x: 0.8, y: 0.8, radius: 0.025 },
        ],
      }),
    });
    const created = ((await createRes.json()) as { holds: Array<{ id: number }> }).holds;
    const holdInProblem = created[0]!.id;
    const holdInAttempt = created[1]!.id;

    const wall = db.prepare("SELECT id FROM walls WHERE slug = 'xwasi'").get() as { id: number };
    const grade = db.prepare('SELECT id FROM grades WHERE wall_id = ? LIMIT 1').get(wall.id) as {
      id: number;
    };
    const user = db.prepare('SELECT id FROM users LIMIT 1').get() as { id: number };
    const probRes = db
      .prepare(
        `INSERT INTO problems (wall_id, snapshot_id, setter_id, grade_id, name, mode)
         VALUES (?, ?, ?, ?, 'HoldRefRoute', 'normal')`
      )
      .run(wall.id, snapshotId, user.id, grade.id);
    const problemId = Number(probRes.lastInsertRowid);

    db.prepare(`INSERT INTO problem_holds (problem_id, hold_id, role) VALUES (?, ?, 'start')`).run(
      problemId,
      holdInProblem
    );
    db.prepare(
      `INSERT INTO attempts (problem_id, user_id, outcome, fell_hold_id) VALUES (?, ?, 'try', ?)`
    ).run(problemId, user.id, holdInAttempt);

    const blockedProblem = await app.request(`/api/holds/${holdInProblem}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    expect(blockedProblem.status).toBe(409);

    const blockedAttempt = await app.request(`/api/holds/${holdInAttempt}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    expect(blockedAttempt.status).toBe(409);
  });

  it('allows non-admin to GET holds (200) and rejects mutations (403)', async () => {
    const getRes = await app.request(`/api/snapshots/${snapshotId}/holds`, {
      headers: { Authorization: `Bearer ${climberToken}` },
    });
    expect(getRes.status).toBe(200);

    const postRes = await app.request(`/api/snapshots/${snapshotId}/holds`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${climberToken}`,
      },
      body: JSON.stringify({ x: 0.5, y: 0.5, radius: 0.03 }),
    });
    expect(postRes.status).toBe(403);
  });

  it('allows admin CRUD on custom grades and refuses deleting default grade', async () => {
    const createRes = await app.request('/api/walls/xwasi/grades', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({ label: 'V-Xtra', color: '#a855f7', rank_order: 6 }),
    });
    expect(createRes.status).toBe(201);
    const createdId = ((await createRes.json()) as { grade: { id: number } }).grade.id;

    const patchRes = await app.request(`/api/grades/${createdId}`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({ label: 'Project X', rank_order: 10 }),
    });
    expect(patchRes.status).toBe(200);
    expect(((await patchRes.json()) as { grade: { label: string; rank_order: number } }).grade).toMatchObject({
      label: 'Project X',
      rank_order: 10,
    });

    const delCustom = await app.request(`/api/grades/${createdId}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    expect(delCustom.status).toBe(200);

    const listRes = await app.request('/api/walls/xwasi/grades');
    const grades = ((await listRes.json()) as { grades: Array<{ id: number; is_default: boolean }> }).grades;
    const defaultGrade = grades.find((g) => g.is_default);
    expect(defaultGrade).toBeDefined();

    const delDefault = await app.request(`/api/grades/${defaultGrade!.id}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    expect(delDefault.status).toBe(400);
  });
});
