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
import { createWallProblemRoutes, createProblemRoutes } from '../src/routes/problems.js';
import { createProblemAttemptsRoutes } from '../src/routes/attempts.js';

describe('problems CRUD, mode addon, partial-reset, and remix', () => {
  let db: DatabaseSync;
  let uploadDir: string;
  let app: Hono;
  let adminToken: string;
  let climberAToken: string;
  let climberBToken: string;
  let snapshot1Id: number;
  let holdIds: number[];

  beforeEach(async () => {
    uploadDir = fs.mkdtempSync(path.join(os.tmpdir(), 'kmp-prob-'));
    db = openDatabase(':memory:');
    seedDefaults(db, { adminNickname: 'admin', adminPin: '1234' });
    app = new Hono();
    app.route('/api/auth', createAuthRoutes(db));
    app.route('/api/walls', createWallRoutes(db, uploadDir));
    app.route('/api/walls', createWallGradeRoutes(db));
    app.route('/api/walls', createWallProblemRoutes(db));
    app.route('/api/snapshots', createSnapshotHoldsRoutes(db));
    app.route('/api/holds', createHoldRoutes(db));
    app.route('/api/grades', createGradeRoutes(db));
    app.route('/api/problems', createProblemRoutes(db));
    app.route('/api/problems', createProblemAttemptsRoutes(db));

    const adminLogin = await app.request('/api/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ nickname: 'admin', pin: '1234' }),
    });
    adminToken = ((await adminLogin.json()) as { token: string }).token;

    const regA = await app.request('/api/auth/register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ nickname: 'ClimberA', pin: '1111' }),
    });
    climberAToken = ((await regA.json()) as { token: string }).token;

    const regB = await app.request('/api/auth/register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ nickname: 'ClimberB', pin: '2222' }),
    });
    climberBToken = ((await regB.json()) as { token: string }).token;

    const png = await sharp({
      create: { width: 100, height: 100, channels: 3, background: { r: 20, g: 30, b: 40 } },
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
    snapshot1Id = ((await snapRes.json()) as { snapshot: { id: number } }).snapshot.id;

    const holdsRes = await app.request(`/api/snapshots/${snapshot1Id}/holds`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({
        holds: [
          { x: 0.2, y: 0.8, radius: 0.03 },
          { x: 0.4, y: 0.6, radius: 0.03 },
          { x: 0.6, y: 0.4, radius: 0.03 },
          { x: 0.8, y: 0.2, radius: 0.03 },
        ],
      }),
    });
    holdIds = ((await holdsRes.json()) as { holds: Array<{ id: number }> }).holds.map((h) => h.id);
  });

  afterEach(() => {
    db.close();
    fs.rmSync(uploadDir, { recursive: true, force: true });
  });

  it('creates a normal problem with start and top holds', async () => {
    const gradesRes = await app.request('/api/walls/xwasi/grades');
    const grades = ((await gradesRes.json()) as { grades: Array<{ id: number; label: string }> }).grades;
    const pedes = grades.find((g) => g.label === 'Pedes')!;

    const res = await app.request('/api/walls/xwasi/problems', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${climberAToken}`,
      },
      body: JSON.stringify({
        name: 'Crimp Pagi',
        description: 'Langsung gas',
        grade_id: pedes.id,
        mode: 'normal',
        holds: [
          { hold_id: holdIds[0], role: 'start' },
          { hold_id: holdIds[1], role: 'hand' },
          { hold_id: holdIds[3], role: 'top' },
        ],
      }),
    });
    expect(res.status).toBe(201);
    const body = (await res.json()) as { problem: { id: number; name: string; holds: unknown[] } };
    expect(body.problem.name).toBe('Crimp Pagi');
    expect(body.problem.holds).toHaveLength(3);
  });

  it('rejects problem missing start or top or referencing holds from another snapshot', async () => {
    const noTop = await app.request('/api/walls/xwasi/problems', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${climberAToken}`,
      },
      body: JSON.stringify({
        name: 'No Top',
        holds: [
          { hold_id: holdIds[0], role: 'start' },
          { hold_id: holdIds[1], role: 'hand' },
        ],
      }),
    });
    expect(noTop.status).toBe(400);

    const noStart = await app.request('/api/walls/xwasi/problems', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${climberAToken}`,
      },
      body: JSON.stringify({
        name: 'No Start',
        holds: [
          { hold_id: holdIds[1], role: 'hand' },
          { hold_id: holdIds[3], role: 'top' },
        ],
      }),
    });
    expect(noStart.status).toBe(400);

    // Upload snapshot 2 and test referencing hold from snapshot 1 against snapshot 2
    const png2 = await sharp({
      create: { width: 100, height: 100, channels: 3, background: { r: 90, g: 30, b: 40 } },
    })
      .png()
      .toBuffer();
    const form2 = new FormData();
    form2.append('image', new Blob([new Uint8Array(png2)], { type: 'image/png' }), 'wall2.png');
    const snap2Res = await app.request('/api/walls/xwasi/snapshots', {
      method: 'POST',
      headers: { Authorization: `Bearer ${adminToken}` },
      body: form2,
    });
    const snapshot2Id = ((await snap2Res.json()) as { snapshot: { id: number } }).snapshot.id;

    const wrongSnap = await app.request('/api/walls/xwasi/problems', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${climberAToken}`,
      },
      body: JSON.stringify({
        name: 'Cross Snap',
        snapshot_id: snapshot2Id,
        holds: [
          { hold_id: holdIds[0], role: 'start' },
          { hold_id: holdIds[3], role: 'top' },
        ],
      }),
    });
    expect(wrongSnap.status).toBe(400);
  });

  it('creates an addon problem with omitted grade_id (auto Unrated) and preserves step_order', async () => {
    const res = await app.request('/api/walls/xwasi/problems', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${climberAToken}`,
      },
      body: JSON.stringify({
        name: 'Add-On Malam',
        mode: 'addon',
        holds: [
          { hold_id: holdIds[0], role: 'start', step_order: 1 },
          { hold_id: holdIds[2], role: 'hand', step_order: 3 },
          { hold_id: holdIds[1], role: 'hand', step_order: 2 },
          { hold_id: holdIds[3], role: 'top', step_order: 4 },
        ],
      }),
    });
    expect(res.status).toBe(201);
    const createdId = ((await res.json()) as { problem: { id: number } }).problem.id;

    const detailRes = await app.request(`/api/problems/${createdId}`);
    expect(detailRes.status).toBe(200);
    const detail = (await detailRes.json()) as {
      problem: {
        mode: string;
        grade: { label: string };
        holds: Array<{ hold_id: number; step_order: number }>;
      };
    };
    expect(detail.problem.mode).toBe('addon');
    expect(detail.problem.grade.label).toBe('Unrated (?)');
    expect(detail.problem.holds.map((h) => h.step_order)).toEqual([1, 2, 3, 4]);
    expect(detail.problem.holds.map((h) => h.hold_id)).toEqual([
      holdIds[0],
      holdIds[1],
      holdIds[2],
      holdIds[3],
    ]);
  });

  it('reports missing_hold_count = 1 when admin marks a hold removed without deleting the problem', async () => {
    const res = await app.request('/api/walls/xwasi/problems', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${climberAToken}`,
      },
      body: JSON.stringify({
        name: 'Kena Reset Sebagian',
        holds: [
          { hold_id: holdIds[0], role: 'start' },
          { hold_id: holdIds[1], role: 'hand' },
          { hold_id: holdIds[3], role: 'top' },
        ],
      }),
    });
    const probId = ((await res.json()) as { problem: { id: number } }).problem.id;

    await app.request(`/api/holds/${holdIds[1]}`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({ status: 'removed' }),
    });

    const listRes = await app.request('/api/walls/xwasi/problems');
    const listBody = (await listRes.json()) as {
      problems: Array<{ id: number; missing_hold_count: number }>;
    };
    const found = listBody.problems.find((p) => p.id === probId);
    expect(found).toBeDefined();
    expect(found?.missing_hold_count).toBe(1);

    const detailRes = await app.request(`/api/problems/${probId}`);
    expect(detailRes.status).toBe(200);
    expect(((await detailRes.json()) as { problem: { missing_hold_count: number } }).problem.missing_hold_count).toBe(1);
  });

  it('links Remix parent_problem_id and exposes parent_problem and remixes', async () => {
    const p1Res = await app.request('/api/walls/xwasi/problems', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${climberAToken}`,
      },
      body: JSON.stringify({
        name: 'Original Jalur',
        holds: [
          { hold_id: holdIds[0], role: 'start' },
          { hold_id: holdIds[3], role: 'top' },
        ],
      }),
    });
    const oldId = ((await p1Res.json()) as { problem: { id: number } }).problem.id;

    const p2Res = await app.request('/api/walls/xwasi/problems', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${climberBToken}`,
      },
      body: JSON.stringify({
        name: 'Remix Jalur',
        parent_problem_id: oldId,
        holds: [
          { hold_id: holdIds[0], role: 'start' },
          { hold_id: holdIds[2], role: 'hand' },
          { hold_id: holdIds[3], role: 'top' },
        ],
      }),
    });
    expect(p2Res.status).toBe(201);
    const newId = ((await p2Res.json()) as { problem: { id: number } }).problem.id;

    const newDetail = (await (await app.request(`/api/problems/${newId}`)).json()) as {
      problem: { parent_problem: { id: number; name: string } | null };
    };
    expect(newDetail.problem.parent_problem).toEqual({ id: oldId, name: 'Original Jalur' });

    const oldDetail = (await (await app.request(`/api/problems/${oldId}`)).json()) as {
      problem: { remixes: Array<{ id: number; name: string }> };
    };
    expect(oldDetail.problem.remixes).toEqual([{ id: newId, name: 'Remix Jalur' }]);
  });

  it('supports filters and sort parameters on GET /api/walls/xwasi/problems', async () => {
    const gradesRes = await app.request('/api/walls/xwasi/grades');
    const grades = ((await gradesRes.json()) as { grades: Array<{ id: number; label: string }> }).grades;
    const pemanasan = grades.find((g) => g.label === 'Pemanasan')!;
    const mustahil = grades.find((g) => g.label === 'Mustahil')!;

    await app.request('/api/walls/xwasi/problems', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${climberAToken}` },
      body: JSON.stringify({
        name: 'Alpha Easy',
        grade_id: pemanasan.id,
        mode: 'normal',
        holds: [
          { hold_id: holdIds[0], role: 'start' },
          { hold_id: holdIds[3], role: 'top' },
        ],
      }),
    });

    await app.request('/api/walls/xwasi/problems', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${climberAToken}` },
      body: JSON.stringify({
        name: 'Beta Hard Addon',
        grade_id: mustahil.id,
        mode: 'addon',
        holds: [
          { hold_id: holdIds[0], role: 'start', step_order: 1 },
          { hold_id: holdIds[3], role: 'top', step_order: 2 },
        ],
      }),
    });

    const byGrade = (await (
      await app.request(`/api/walls/xwasi/problems?grade_id=${pemanasan.id}`)
    ).json()) as { problems: Array<{ name: string }> };
    expect(byGrade.problems.map((p) => p.name)).toEqual(['Alpha Easy']);

    const byMode = (await (
      await app.request('/api/walls/xwasi/problems?mode=addon')
    ).json()) as { problems: Array<{ name: string }> };
    expect(byMode.problems.map((p) => p.name)).toEqual(['Beta Hard Addon']);

    const byUnclaimed = (await (
      await app.request('/api/walls/xwasi/problems?unclaimed_fa=1')
    ).json()) as { problems: Array<{ name: string }> };
    expect(byUnclaimed.problems).toHaveLength(2);

    const bySearch = (await (
      await app.request('/api/walls/xwasi/problems?q=beta')
    ).json()) as { problems: Array<{ name: string }> };
    expect(bySearch.problems.map((p) => p.name)).toEqual(['Beta Hard Addon']);

    const byGradeDesc = (await (
      await app.request('/api/walls/xwasi/problems?sort=grade_desc')
    ).json()) as { problems: Array<{ name: string }> };
    expect(byGradeDesc.problems.map((p) => p.name)).toEqual(['Beta Hard Addon', 'Alpha Easy']);

    const byGradeAsc = (await (
      await app.request('/api/walls/xwasi/problems?sort=grade_asc')
    ).json()) as { problems: Array<{ name: string }> };
    expect(byGradeAsc.problems.map((p) => p.name)).toEqual(['Alpha Easy', 'Beta Hard Addon']);
  });

  it('allows only setter or admin to archive a problem (other climber gets 403)', async () => {
    const createRes = await app.request('/api/walls/xwasi/problems', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${climberAToken}` },
      body: JSON.stringify({
        name: 'Milik A',
        holds: [
          { hold_id: holdIds[0], role: 'start' },
          { hold_id: holdIds[3], role: 'top' },
        ],
      }),
    });
    const probId = ((await createRes.json()) as { problem: { id: number } }).problem.id;

    const forbidden = await app.request(`/api/problems/${probId}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${climberBToken}` },
      body: JSON.stringify({ status: 'archived' }),
    });
    expect(forbidden.status).toBe(403);

    const bySetter = await app.request(`/api/problems/${probId}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${climberAToken}` },
      body: JSON.stringify({ status: 'archived' }),
    });
    expect(bySetter.status).toBe(200);
    expect(((await bySetter.json()) as { problem: { status: string } }).problem.status).toBe('archived');

    const byAdmin = await app.request(`/api/problems/${probId}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({ status: 'active' }),
    });
    expect(byAdmin.status).toBe(200);
    expect(((await byAdmin.json()) as { problem: { status: string } }).problem.status).toBe('active');
  });

  it('auto-detects only the panel snapshots used by a multi-panel problem', async () => {
    const mkSnap = async (label: string, order: number) => {
      const png = await sharp({
        create: { width: 100, height: 100, channels: 3, background: { r: 40, g: 50, b: 60 } },
      }).png().toBuffer();
      const form = new FormData();
      form.append('image', new Blob([new Uint8Array(png)], { type: 'image/png' }), `${label}.png`);
      form.append('panel_label', label);
      form.append('panel_order', String(order));
      const r = await app.request('/api/walls/xwasi/snapshots', {
        method: 'POST',
        headers: { Authorization: `Bearer ${adminToken}` },
        body: form,
      });
      const snapId = ((await r.json()) as { snapshot: { id: number } }).snapshot.id;
      const hRes = await app.request(`/api/snapshots/${snapId}/holds`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
        body: JSON.stringify({ holds: [{ x: 0.5, y: 0.5, radius: 0.04 }] }),
      });
      const hId = ((await hRes.json()) as { holds: Array<{ id: number }> }).holds[0]!.id;
      return { snapId, hId };
    };

    const corner = await mkSnap('Corner', 2);
    await mkSnap('Papan 2', 3); // Unused panel — must NOT appear in problem.snapshots

    const createRes = await app.request('/api/walls/xwasi/problems', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${climberAToken}` },
      body: JSON.stringify({
        name: 'Traverse Corner',
        mode: 'normal',
        holds: [
          { hold_id: holdIds[0], role: 'start' },
          { hold_id: corner.hId, role: 'top' },
        ],
      }),
    });
    expect(createRes.status).toBe(201);
    const body = (await createRes.json()) as {
      problem: {
        snapshots: Array<{ id: number; panel_label: string; hold_count: number }>;
        holds: Array<{ hold_id: number; snapshot_id: number; panel_label: string }>;
      };
    };
    expect(body.problem.snapshots.map((s) => s.panel_label)).toEqual(['Papan 1', 'Corner']);
    expect(body.problem.snapshots.map((s) => s.hold_count)).toEqual([1, 1]);

    const listRes = await app.request('/api/walls/xwasi/problems');
    expect(listRes.status).toBe(200);
    const listBody = (await listRes.json()) as {
      problems: Array<{
        name: string;
        preview?: {
          image_url: string;
          panel_label: string;
          panel_count: number;
          holds: Array<{ role: string }>;
        };
      }>;
    };
    const traverse = listBody.problems.find((p) => p.name === 'Traverse Corner');
    expect(traverse?.preview).toBeDefined();
    expect(traverse?.preview?.panel_count).toBe(2);
    expect(traverse?.preview?.image_url).toMatch(/^\/uploads\/.+\.webp$/);
    expect(traverse?.preview?.holds.length).toBeGreaterThanOrEqual(1);
  });

  it('marks is_snapshot_outdated without inflating missing_hold_count when snapshot is deactivated', async () => {
    const pRes = await app.request('/api/walls/xwasi/problems', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${climberAToken}`,
      },
      body: JSON.stringify({
        name: 'Jalur Snapshot Lama',
        holds: [
          { hold_id: holdIds[0], role: 'start' },
          { hold_id: holdIds[3], role: 'top' },
        ],
      }),
    });
    expect(pRes.status).toBe(201);
    const probId = ((await pRes.json()) as { problem: { id: number } }).problem.id;

    // Upload a new snapshot on the same panel_label ('Papan 1') to deactivate v1
    const png2 = await sharp({
      create: { width: 100, height: 100, channels: 3, background: { r: 20, g: 30, b: 40 } },
    })
      .png()
      .toBuffer();
    const form = new FormData();
    form.append('image', new Blob([new Uint8Array(png2)], { type: 'image/png' }), 'papan1-v2.png');
    form.append('panel_label', 'Papan 1');
    const snapRes = await app.request('/api/walls/xwasi/snapshots', {
      method: 'POST',
      headers: { Authorization: `Bearer ${adminToken}` },
      body: form,
    });
    expect(snapRes.status).toBe(201);

    const listRes = await app.request('/api/walls/xwasi/problems');
    const listBody = (await listRes.json()) as {
      problems: Array<{ id: number; missing_hold_count: number; is_snapshot_outdated: boolean }>;
    };
    const found = listBody.problems.find((p) => p.id === probId);
    expect(found?.is_snapshot_outdated).toBe(true);
    expect(found?.missing_hold_count).toBe(0);

    const detailRes = await app.request(`/api/problems/${probId}`);
    const detail = (await detailRes.json()) as {
      problem: { missing_hold_count: number; is_snapshot_outdated: boolean };
    };
    expect(detail.problem.is_snapshot_outdated).toBe(true);
    expect(detail.problem.missing_hold_count).toBe(0);
  });

  it('allows setter to edit metadata, mode, and holds before any send/flash and exposes holds_locked=false', async () => {
    const gradesRes = await app.request('/api/walls/xwasi/grades');
    const grades = ((await gradesRes.json()) as { grades: Array<{ id: number; label: string }> }).grades;
    const pedes = grades.find((g) => g.label === 'Pedes') ?? grades[grades.length - 1]!;

    const createRes = await app.request('/api/walls/xwasi/problems', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${climberAToken}` },
      body: JSON.stringify({
        name: 'Draft Awal',
        description: 'Beta awal',
        mode: 'normal',
        holds: [
          { hold_id: holdIds[0], role: 'start' },
          { hold_id: holdIds[1], role: 'hand' },
          { hold_id: holdIds[3], role: 'top' },
        ],
      }),
    });
    expect(createRes.status).toBe(201);
    const created = ((await createRes.json()) as { problem: { id: number; holds_locked: boolean } }).problem;
    expect(created.holds_locked).toBe(false);

    const patchRes = await app.request(`/api/problems/${created.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${climberAToken}` },
      body: JSON.stringify({
        name: 'Jalur Revisi',
        description: 'Beta baru setelah cek',
        grade_id: pedes.id,
        mode: 'addon',
        holds: [
          { hold_id: holdIds[0], role: 'start', step_order: 1 },
          { hold_id: holdIds[2], role: 'foot', step_order: 2 },
          { hold_id: holdIds[3], role: 'top', step_order: 3 },
        ],
      }),
    });
    expect(patchRes.status).toBe(200);
    const updated = (await patchRes.json()) as {
      problem: {
        name: string;
        description: string;
        mode: string;
        holds_locked: boolean;
        grade: { id: number };
        holds: Array<{ hold_id: number; role: string; step_order: number | null }>;
      };
    };
    expect(updated.problem.name).toBe('Jalur Revisi');
    expect(updated.problem.description).toBe('Beta baru setelah cek');
    expect(updated.problem.grade.id).toBe(pedes.id);
    expect(updated.problem.mode).toBe('addon');
    expect(updated.problem.holds_locked).toBe(false);
    expect(updated.problem.holds.map((h) => [h.hold_id, h.role, h.step_order])).toEqual([
      [holdIds[0], 'start', 1],
      [holdIds[2], 'foot', 2],
      [holdIds[3], 'top', 3],
    ]);
  });

  it('allows hold edit when only try attempts exist and clears only orphaned fell_hold_id', async () => {
    const createRes = await app.request('/api/walls/xwasi/problems', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${climberAToken}` },
      body: JSON.stringify({
        name: 'Forerunning Route',
        holds: [
          { hold_id: holdIds[0], role: 'start' },
          { hold_id: holdIds[1], role: 'hand' },
          { hold_id: holdIds[2], role: 'hand' },
          { hold_id: holdIds[3], role: 'top' },
        ],
      }),
    });
    const probId = ((await createRes.json()) as { problem: { id: number } }).problem.id;

    // Two try attempts: one falls on holdIds[1] (will be removed), one falls on holdIds[2] (will remain)
    const try1 = await app.request(`/api/problems/${probId}/attempts`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${climberBToken}` },
      body: JSON.stringify({ outcome: 'try', fell_hold_id: holdIds[1], note: 'jatuh di hold 1' }),
    });
    expect(try1.status).toBe(201);
    const try2 = await app.request(`/api/problems/${probId}/attempts`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${climberBToken}` },
      body: JSON.stringify({ outcome: 'try', fell_hold_id: holdIds[2], note: 'jatuh di hold 2' }),
    });
    expect(try2.status).toBe(201);

    const patchRes = await app.request(`/api/problems/${probId}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${climberAToken}` },
      body: JSON.stringify({
        holds: [
          { hold_id: holdIds[0], role: 'start' },
          { hold_id: holdIds[2], role: 'hand' },
          { hold_id: holdIds[3], role: 'top' },
        ],
      }),
    });
    expect(patchRes.status).toBe(200);

    const rows = db
      .prepare('SELECT note, fell_hold_id FROM attempts WHERE problem_id = ? ORDER BY id ASC')
      .all(probId) as Array<{ note: string; fell_hold_id: number | null }>;
    expect(rows).toEqual([
      { note: 'jatuh di hold 1', fell_hold_id: null },
      { note: 'jatuh di hold 2', fell_hold_id: holdIds[2] },
    ]);
  });

  it('locks holds and mode changes with 409 after a send/flash while still allowing metadata edits', async () => {
    const createRes = await app.request('/api/walls/xwasi/problems', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${climberAToken}` },
      body: JSON.stringify({
        name: 'Sudah Disend',
        holds: [
          { hold_id: holdIds[0], role: 'start' },
          { hold_id: holdIds[3], role: 'top' },
        ],
      }),
    });
    const probId = ((await createRes.json()) as { problem: { id: number } }).problem.id;

    const flashRes = await app.request(`/api/problems/${probId}/attempts`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${climberBToken}` },
      body: JSON.stringify({ outcome: 'flash' }),
    });
    expect(flashRes.status).toBe(201);

    const detailRes = await app.request(`/api/problems/${probId}`);
    expect(((await detailRes.json()) as { problem: { holds_locked: boolean } }).problem.holds_locked).toBe(true);

    // Changing holds must be rejected with 409
    const lockedHolds = await app.request(`/api/problems/${probId}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${climberAToken}` },
      body: JSON.stringify({
        holds: [
          { hold_id: holdIds[0], role: 'start' },
          { hold_id: holdIds[1], role: 'hand' },
          { hold_id: holdIds[3], role: 'top' },
        ],
      }),
    });
    expect(lockedHolds.status).toBe(409);

    // Changing mode must also be rejected with 409
    const lockedMode = await app.request(`/api/problems/${probId}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${climberAToken}` },
      body: JSON.stringify({ mode: 'addon' }),
    });
    expect(lockedMode.status).toBe(409);

    // Metadata-only edit must still succeed with 200
    const metaOk = await app.request(`/api/problems/${probId}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${climberAToken}` },
      body: JSON.stringify({ name: 'Sudah Disend (Typo Fix)', description: 'Beta baru' }),
    });
    expect(metaOk.status).toBe(200);
    const metaBody = (await metaOk.json()) as { problem: { name: string; description: string; holds_locked: boolean } };
    expect(metaBody.problem.name).toBe('Sudah Disend (Typo Fix)');
    expect(metaBody.problem.description).toBe('Beta baru');
    expect(metaBody.problem.holds_locked).toBe(true);
  });

  it('rejects switching mode to addon without holds payload (400) and recomputes snapshot_id on cross-panel edit', async () => {
    // Create a second active panel snapshot with a hold
    const png = await sharp({
      create: { width: 100, height: 100, channels: 3, background: { r: 30, g: 40, b: 50 } },
    }).png().toBuffer();
    const form = new FormData();
    form.append('image', new Blob([new Uint8Array(png)], { type: 'image/png' }), 'papan2.png');
    form.append('panel_label', 'Papan 2');
    form.append('panel_order', '2');
    const snapRes = await app.request('/api/walls/xwasi/snapshots', {
      method: 'POST',
      headers: { Authorization: `Bearer ${adminToken}` },
      body: form,
    });
    const snap2Id = ((await snapRes.json()) as { snapshot: { id: number } }).snapshot.id;
    const h2Res = await app.request(`/api/snapshots/${snap2Id}/holds`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({ holds: [{ x: 0.4, y: 0.6, radius: 0.04 }] }),
    });
    const holdOnSnap2 = ((await h2Res.json()) as { holds: Array<{ id: number }> }).holds[0]!.id;

    const createRes = await app.request('/api/walls/xwasi/problems', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${climberAToken}` },
      body: JSON.stringify({
        name: 'Switch Panel',
        holds: [
          { hold_id: holdIds[0], role: 'start' },
          { hold_id: holdIds[3], role: 'top' },
        ],
      }),
    });
    const probId = ((await createRes.json()) as { problem: { id: number } }).problem.id;

    const badAddon = await app.request(`/api/problems/${probId}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${climberAToken}` },
      body: JSON.stringify({ mode: 'addon' }),
    });
    expect(badAddon.status).toBe(400);

    // Move start hold to Papan 2 -> primary snapshot_id must update to snap2Id
    const moved = await app.request(`/api/problems/${probId}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${climberAToken}` },
      body: JSON.stringify({
        holds: [
          { hold_id: holdOnSnap2, role: 'start' },
          { hold_id: holdIds[3], role: 'top' },
        ],
      }),
    });
    expect(moved.status).toBe(200);
    const movedBody = (await moved.json()) as { problem: { snapshot_id: number } };
    expect(movedBody.problem.snapshot_id).toBe(snap2Id);
  });

  it('rejects non-setter edit of holds with 403 and allows admin edit before send', async () => {
    const createRes = await app.request('/api/walls/xwasi/problems', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${climberAToken}` },
      body: JSON.stringify({
        name: 'Admin Editable',
        holds: [
          { hold_id: holdIds[0], role: 'start' },
          { hold_id: holdIds[3], role: 'top' },
        ],
      }),
    });
    const probId = ((await createRes.json()) as { problem: { id: number } }).problem.id;

    const forbidden = await app.request(`/api/problems/${probId}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${climberBToken}` },
      body: JSON.stringify({
        holds: [
          { hold_id: holdIds[0], role: 'start' },
          { hold_id: holdIds[1], role: 'hand' },
          { hold_id: holdIds[3], role: 'top' },
        ],
      }),
    });
    expect(forbidden.status).toBe(403);

    const byAdmin = await app.request(`/api/problems/${probId}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({
        holds: [
          { hold_id: holdIds[0], role: 'start' },
          { hold_id: holdIds[1], role: 'hand' },
          { hold_id: holdIds[3], role: 'top' },
        ],
      }),
    });
    expect(byAdmin.status).toBe(200);
    expect(((await byAdmin.json()) as { problem: { holds: unknown[] } }).problem.holds).toHaveLength(3);
  });

  it('preserves independent fields under concurrent PATCH requests without lost update', async () => {
    const createRes = await app.request('/api/walls/xwasi/problems', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${climberAToken}` },
      body: JSON.stringify({
        name: 'OrigName',
        description: 'OrigDesc',
        holds: [
          { hold_id: holdIds[0], role: 'start' },
          { hold_id: holdIds[3], role: 'top' },
        ],
      }),
    });
    expect(createRes.status).toBe(201);
    const probId = ((await createRes.json()) as { problem: { id: number } }).problem.id;

    const [res1, res2] = await Promise.all([
      app.request(`/api/problems/${probId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${climberAToken}` },
        body: JSON.stringify({ name: 'ConcurrentName' }),
      }),
      app.request(`/api/problems/${probId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${climberAToken}` },
        body: JSON.stringify({ description: 'ConcurrentDesc' }),
      }),
    ]);
    expect(res1.status).toBe(200);
    expect(res2.status).toBe(200);

    const detail = (await (await app.request(`/api/problems/${probId}`)).json()) as {
      problem: { name: string; description: string };
    };
    expect(detail.problem.name).toBe('ConcurrentName');
    expect(detail.problem.description).toBe('ConcurrentDesc');
  });

  it('rejects PATCH holds containing removed hold or hold from inactive snapshot (400)', async () => {
    const createRes = await app.request('/api/walls/xwasi/problems', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${climberAToken}` },
      body: JSON.stringify({
        name: 'Snapshot Guard',
        holds: [
          { hold_id: holdIds[0], role: 'start' },
          { hold_id: holdIds[3], role: 'top' },
        ],
      }),
    });
    expect(createRes.status).toBe(201);
    const probId = ((await createRes.json()) as { problem: { id: number } }).problem.id;

    // 1. Mark holdIds[1] as removed, then attempt PATCH referencing it -> 400
    const removeHoldRes = await app.request(`/api/holds/${holdIds[1]}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({ status: 'removed' }),
    });
    expect(removeHoldRes.status).toBe(200);

    const removedPatch = await app.request(`/api/problems/${probId}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${climberAToken}` },
      body: JSON.stringify({
        holds: [
          { hold_id: holdIds[0], role: 'start' },
          { hold_id: holdIds[1], role: 'hand' },
          { hold_id: holdIds[3], role: 'top' },
        ],
      }),
    });
    expect(removedPatch.status).toBe(400);

    // 2. Upload v2 snapshot on Papan 1 so snapshot1Id becomes inactive, add holds to v2
    const png = await sharp({
      create: { width: 100, height: 100, channels: 3, background: { r: 60, g: 70, b: 80 } },
    })
      .png()
      .toBuffer();
    const form = new FormData();
    form.append('image', new Blob([new Uint8Array(png)], { type: 'image/png' }), 'papan1-v2.png');
    form.append('panel_label', 'Papan 1');
    const v2Res = await app.request('/api/walls/xwasi/snapshots', {
      method: 'POST',
      headers: { Authorization: `Bearer ${adminToken}` },
      body: form,
    });
    expect(v2Res.status).toBe(201);
    const snap2Id = ((await v2Res.json()) as { snapshot: { id: number } }).snapshot.id;

    const v2HoldsRes = await app.request(`/api/snapshots/${snap2Id}/holds`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({
        holds: [
          { x: 0.2, y: 0.8, radius: 0.03 },
          { x: 0.8, y: 0.2, radius: 0.03 },
        ],
      }),
    });
    expect(v2HoldsRes.status).toBe(201);
    const v2HoldIds = ((await v2HoldsRes.json()) as { holds: Array<{ id: number }> }).holds.map((h) => h.id);
    expect(v2HoldIds).toHaveLength(2);

    // PATCH using holds from inactive snapshot1Id -> 400
    const inactivePatch = await app.request(`/api/problems/${probId}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${climberAToken}` },
      body: JSON.stringify({
        holds: [
          { hold_id: holdIds[0], role: 'start' },
          { hold_id: holdIds[3], role: 'top' },
        ],
      }),
    });
    expect(inactivePatch.status).toBe(400);
  });

  it('clears step_order when switching addon to normal without holds and locks on send (including setter send)', async () => {
    const createRes = await app.request('/api/walls/xwasi/problems', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${climberAToken}` },
      body: JSON.stringify({
        name: 'Addon to Normal',
        mode: 'addon',
        holds: [
          { hold_id: holdIds[0], role: 'start', step_order: 1 },
          { hold_id: holdIds[3], role: 'top', step_order: 2 },
        ],
      }),
    });
    expect(createRes.status).toBe(201);
    const probId = ((await createRes.json()) as { problem: { id: number } }).problem.id;

    const toNormal = await app.request(`/api/problems/${probId}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${climberAToken}` },
      body: JSON.stringify({ mode: 'normal' }),
    });
    expect(toNormal.status).toBe(200);
    const normalBody = (await toNormal.json()) as {
      problem: {
        mode: string;
        holds: Array<{ hold_id: number; step_order: number | null }>;
      };
    };
    expect(normalBody.problem.mode).toBe('normal');
    expect(normalBody.problem.holds.map((h) => h.step_order)).toEqual([null, null]);

    // Setter logs a send -> must still lock holds_locked = true
    const sendRes = await app.request(`/api/problems/${probId}/attempts`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${climberAToken}` },
      body: JSON.stringify({ outcome: 'send' }),
    });
    expect(sendRes.status).toBe(201);

    const detailRes = await app.request(`/api/problems/${probId}`);
    expect(detailRes.status).toBe(200);
    expect(((await detailRes.json()) as { problem: { holds_locked: boolean } }).problem.holds_locked).toBe(true);

    const lockedPatch = await app.request(`/api/problems/${probId}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${climberAToken}` },
      body: JSON.stringify({
        holds: [
          { hold_id: holdIds[0], role: 'start' },
          { hold_id: holdIds[1], role: 'hand' },
          { hold_id: holdIds[3], role: 'top' },
        ],
      }),
    });
    expect(lockedPatch.status).toBe(409);
  });
});
