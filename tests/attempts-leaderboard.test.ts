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
import { createSnapshotHoldsRoutes } from '../src/routes/holds.js';
import { createWallGradeRoutes } from '../src/routes/grades.js';
import { createWallProblemRoutes, createProblemRoutes } from '../src/routes/problems.js';
import { createProblemAttemptsRoutes, createWallFeedRoutes } from '../src/routes/attempts.js';
import { createWallLeaderboardRoutes } from '../src/routes/leaderboard.js';

describe('attempts, FA detection, feed, and leaderboard', () => {
  let db: DatabaseSync;
  let uploadDir: string;
  let app: Hono;
  let adminToken: string;
  let setterToken: string;
  let climberBToken: string;
  let climberCToken: string;
  let holdIds: number[];
  let problemId: number;
  let outsideHoldId: number;

  beforeEach(async () => {
    uploadDir = fs.mkdtempSync(path.join(os.tmpdir(), 'kmp-att-'));
    db = openDatabase(':memory:');
    seedDefaults(db, { adminNickname: 'admin', adminPin: '1234' });
    app = new Hono();
    app.route('/api/auth', createAuthRoutes(db));
    app.route('/api/walls', createWallRoutes(db, uploadDir));
    app.route('/api/walls', createWallGradeRoutes(db));
    app.route('/api/walls', createWallProblemRoutes(db));
    app.route('/api/walls', createWallFeedRoutes(db));
    app.route('/api/walls', createWallLeaderboardRoutes(db));
    app.route('/api/snapshots', createSnapshotHoldsRoutes(db));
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
      body: JSON.stringify({ nickname: 'SetterA', pin: '1111' }),
    });
    setterToken = ((await regA.json()) as { token: string }).token;

    const regB = await app.request('/api/auth/register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ nickname: 'ClimberB', pin: '2222' }),
    });
    climberBToken = ((await regB.json()) as { token: string }).token;

    const regC = await app.request('/api/auth/register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ nickname: 'ClimberC', pin: '3333' }),
    });
    climberCToken = ((await regC.json()) as { token: string }).token;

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
    const snapshotId = ((await snapRes.json()) as { snapshot: { id: number } }).snapshot.id;

    const holdsRes = await app.request(`/api/snapshots/${snapshotId}/holds`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({
        holds: [
          { x: 0.2, y: 0.8, radius: 0.03 },
          { x: 0.5, y: 0.5, radius: 0.03 },
          { x: 0.8, y: 0.2, radius: 0.03 },
          { x: 0.9, y: 0.9, radius: 0.03 },
        ],
      }),
    });
    holdIds = ((await holdsRes.json()) as { holds: Array<{ id: number }> }).holds.map((h) => h.id);
    outsideHoldId = holdIds[3]!;

    const probRes = await app.request('/api/walls/xwasi/problems', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${setterToken}` },
      body: JSON.stringify({
        name: 'Dyno Tengah',
        holds: [
          { hold_id: holdIds[0], role: 'start' },
          { hold_id: holdIds[1], role: 'hand' },
          { hold_id: holdIds[2], role: 'top' },
        ],
      }),
    });
    problemId = ((await probRes.json()) as { problem: { id: number } }).problem.id;
  });

  afterEach(() => {
    db.close();
    fs.rmSync(uploadDir, { recursive: true, force: true });
  });

  it('allows flash on first attempt and rejects flash after a prior try', async () => {
    const firstFlash = await app.request(`/api/problems/${problemId}/attempts`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${climberBToken}` },
      body: JSON.stringify({ outcome: 'flash', note: 'Langsung top!' }),
    });
    expect(firstFlash.status).toBe(201);

    const tryFirst = await app.request(`/api/problems/${problemId}/attempts`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${climberCToken}` },
      body: JSON.stringify({ outcome: 'try', fell_hold_id: holdIds[1] }),
    });
    expect(tryFirst.status).toBe(201);

    const lateFlash = await app.request(`/api/problems/${problemId}/attempts`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${climberCToken}` },
      body: JSON.stringify({ outcome: 'flash' }),
    });
    expect(lateFlash.status).toBe(400);
  });

  it('rejects fell_hold_id that does not belong to the problem with 400', async () => {
    const res = await app.request(`/api/problems/${problemId}/attempts`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${climberBToken}` },
      body: JSON.stringify({ outcome: 'try', fell_hold_id: outsideHoldId }),
    });
    expect(res.status).toBe(400);
  });

  it('enforces First Ascent (FA) rules: setter never triggers FA, first non-setter does, second does not', async () => {
    const setterSend = await app.request(`/api/problems/${problemId}/attempts`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${setterToken}` },
      body: JSON.stringify({ outcome: 'send' }),
    });
    expect(setterSend.status).toBe(201);
    expect(((await setterSend.json()) as { is_fa: boolean }).is_fa).toBe(false);

    const firstNonSetter = await app.request(`/api/problems/${problemId}/attempts`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${climberBToken}` },
      body: JSON.stringify({ outcome: 'flash' }),
    });
    expect(firstNonSetter.status).toBe(201);
    expect(((await firstNonSetter.json()) as { is_fa: boolean }).is_fa).toBe(true);

    const secondNonSetter = await app.request(`/api/problems/${problemId}/attempts`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${climberCToken}` },
      body: JSON.stringify({ outcome: 'send' }),
    });
    expect(secondNonSetter.status).toBe(201);
    expect(((await secondNonSetter.json()) as { is_fa: boolean }).is_fa).toBe(false);
  });

  it('returns latest attempts in feed ordered descending with FA flag', async () => {
    await app.request(`/api/problems/${problemId}/attempts`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${climberBToken}` },
      body: JSON.stringify({ outcome: 'flash', note: 'Sikat' }),
    });
    await app.request(`/api/problems/${problemId}/attempts`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${climberCToken}` },
      body: JSON.stringify({ outcome: 'try', fell_hold_id: holdIds[1] }),
    });

    const feedRes = await app.request('/api/walls/xwasi/feed?limit=10');
    expect(feedRes.status).toBe(200);
    const feed = ((await feedRes.json()) as {
      feed: Array<{ nickname: string; outcome: string; is_fa: boolean; problem_name: string }>;
    }).feed;
    expect(feed).toHaveLength(2);
    expect(feed[0]?.nickname).toBe('ClimberC');
    expect(feed[0]?.outcome).toBe('try');
    expect(feed[0]?.is_fa).toBe(false);
    expect(feed[1]?.nickname).toBe('ClimberB');
    expect(feed[1]?.is_fa).toBe(true);
    expect(feed[1]?.problem_name).toBe('Dyno Tengah');
  });

  it('ranks climbers accurately on leaderboard across period=week and period=all', async () => {
    // ClimberB flashes problem 1 (FA)
    await app.request(`/api/problems/${problemId}/attempts`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${climberBToken}` },
      body: JSON.stringify({ outcome: 'flash' }),
    });

    // ClimberC sets a second problem and gets an old backdated send (>10 days ago)
    const prob2Res = await app.request('/api/walls/xwasi/problems', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${climberCToken}` },
      body: JSON.stringify({
        name: 'Jalur C',
        holds: [
          { hold_id: holdIds[0], role: 'start' },
          { hold_id: holdIds[2], role: 'top' },
        ],
      }),
    });
    const problem2Id = ((await prob2Res.json()) as { problem: { id: number } }).problem.id;

    // Backdate an older problem & ClimberC's send on it to 14 days ago
    const oldDate = new Date(Date.now() - 14 * 86400 * 1000).toISOString();
    const oldProbRes = await app.request('/api/walls/xwasi/problems', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${setterToken}` },
      body: JSON.stringify({
        name: 'Jalur Lama',
        holds: [
          { hold_id: holdIds[0], role: 'start' },
          { hold_id: holdIds[2], role: 'top' },
        ],
      }),
    });
    const oldProbId = ((await oldProbRes.json()) as { problem: { id: number } }).problem.id;
    db.prepare('UPDATE problems SET created_at = ? WHERE id = ?').run(oldDate, oldProbId);

    const climberCUser = db.prepare("SELECT id FROM users WHERE nickname = 'ClimberC'").get() as { id: number };
    db.prepare(
      "INSERT INTO attempts (problem_id, user_id, outcome, note, created_at) VALUES (?, ?, 'send', '', ?)"
    ).run(oldProbId, climberCUser.id, oldDate);

    // Also ClimberB sends problem2 today (another FA)
    await app.request(`/api/problems/${problem2Id}/attempts`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${climberBToken}` },
      body: JSON.stringify({ outcome: 'send' }),
    });

    const weekRes = await app.request('/api/walls/xwasi/leaderboard?period=week');
    expect(weekRes.status).toBe(200);
    const weekBoard = ((await weekRes.json()) as {
      leaderboard: Array<{
        nickname: string;
        sends: number;
        flashes: number;
        fa_count: number;
        problems_set: number;
      }>;
    }).leaderboard;

    const bWeek = weekBoard.find((r) => r.nickname === 'ClimberB')!;
    const cWeek = weekBoard.find((r) => r.nickname === 'ClimberC')!;
    const aWeek = weekBoard.find((r) => r.nickname === 'SetterA')!;
    expect(bWeek).toMatchObject({ sends: 2, flashes: 1, fa_count: 2, problems_set: 0 });
    expect(cWeek).toMatchObject({ sends: 0, flashes: 0, fa_count: 0, problems_set: 1 });
    expect(aWeek).toMatchObject({ sends: 0, flashes: 0, fa_count: 0, problems_set: 1 });

    const allRes = await app.request('/api/walls/xwasi/leaderboard?period=all');
    expect(allRes.status).toBe(200);
    const allBoard = ((await allRes.json()) as {
      leaderboard: Array<{ nickname: string; sends: number }>;
    }).leaderboard;
    const cAll = allBoard.find((r) => r.nickname === 'ClimberC')!;
    expect(cAll.sends).toBe(1);
  });
});
