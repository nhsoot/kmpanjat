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
    expect(lateFlash.status).toBe(409);
    expect(((await lateFlash.json()) as { error: string }).error).toBe(
      'Sudah pernah coba jalur ini — log sebagai Send aja!'
    );

    const longNote = 'x'.repeat(250);
    const noteRes = await app.request(`/api/problems/${problemId}/attempts`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${climberCToken}` },
      body: JSON.stringify({ outcome: 'send', note: longNote }),
    });
    expect(noteRes.status).toBe(201);
    expect(((await noteRes.json()) as { attempt: { note: string } }).attempt.note).toHaveLength(200);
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
    const firstNonSetterBody = (await firstNonSetter.json()) as { is_fa: boolean; claimed_fa: boolean };
    expect(firstNonSetterBody.is_fa).toBe(true);
    expect(firstNonSetterBody.claimed_fa).toBe(true);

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

  it('computes 4-tab 1000/S leaderboard accurately across period=all and period=month', async () => {
    // SetterA creates P2
    const prob2Res = await app.request('/api/walls/xwasi/problems', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${setterToken}` },
      body: JSON.stringify({
        name: 'Jalur 2',
        holds: [
          { hold_id: holdIds[0], role: 'start' },
          { hold_id: holdIds[2], role: 'top' },
        ],
      }),
    });
    const problem2Id = ((await prob2Res.json()) as { problem: { id: number } }).problem.id;

    // ClimberB tries P1, fails flash with 409, then sends P1 (claims FA)
    await app.request(`/api/problems/${problemId}/attempts`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${climberBToken}` },
      body: JSON.stringify({ outcome: 'try', fell_hold_id: holdIds[1] }),
    });
    const sendB = await app.request(`/api/problems/${problemId}/attempts`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${climberBToken}` },
      body: JSON.stringify({ outcome: 'send' }),
    });
    expect(((await sendB.json()) as { claimed_fa: boolean }).claimed_fa).toBe(true);

    // ClimberC flashes P1, then logs a duplicate send (must NOT double-count)
    await app.request(`/api/problems/${problemId}/attempts`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${climberCToken}` },
      body: JSON.stringify({ outcome: 'flash' }),
    });
    const dupC = await app.request(`/api/problems/${problemId}/attempts`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${climberCToken}` },
      body: JSON.stringify({ outcome: 'send' }),
    });
    expect(dupC.status).toBe(201);

    // SetterA sends own P2 (must NOT award FA)
    const setterSendP2 = await app.request(`/api/problems/${problem2Id}/attempts`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${setterToken}` },
      body: JSON.stringify({ outcome: 'send' }),
    });
    expect(((await setterSendP2.json()) as { claimed_fa: boolean }).claimed_fa).toBe(false);

    const allRes = await app.request('/api/walls/xwasi/leaderboard?period=all');
    expect(allRes.status).toBe(200);
    const allBoard = (await allRes.json()) as {
      period: string;
      month: string;
      score: Array<{ nickname: string; score: number }>;
      fa: Array<{ nickname: string; fa_count: number }>;
      volume: Array<{ nickname: string; sends: number }>;
      setter: Array<{ nickname: string; unique_climbers: number }>;
    };

    expect(allBoard.period).toBe('all');
    // P1 has 2 unique senders -> base = 500; ClimberC flash = 575, ClimberB send = 500
    const scoreC = allBoard.score.find((r) => r.nickname === 'ClimberC')!;
    const scoreB = allBoard.score.find((r) => r.nickname === 'ClimberB')!;
    expect(scoreC.score).toBe(575);
    expect(scoreB.score).toBe(500);
    expect(allBoard.score.indexOf(scoreC)).toBeLessThan(allBoard.score.indexOf(scoreB));

    expect(allBoard.fa.find((r) => r.nickname === 'ClimberB')?.fa_count).toBe(1);
    expect(allBoard.fa.find((r) => r.nickname === 'ClimberC')).toBeUndefined();
    expect(allBoard.fa.find((r) => r.nickname === 'SetterA')).toBeUndefined();

    expect(allBoard.volume.find((r) => r.nickname === 'ClimberB')?.sends).toBe(1);
    expect(allBoard.volume.find((r) => r.nickname === 'ClimberC')?.sends).toBe(1);

    expect(allBoard.setter.find((r) => r.nickname === 'SetterA')?.unique_climbers).toBe(2);

    // Month filter with empty past month
    const oldMonthRes = await app.request('/api/walls/xwasi/leaderboard?period=month&month=2025-01');
    expect(oldMonthRes.status).toBe(200);
    const oldMonth = (await oldMonthRes.json()) as {
      period: string;
      month: string;
      score: unknown[];
      fa: unknown[];
      volume: unknown[];
      setter: unknown[];
    };
    expect(oldMonth).toMatchObject({ period: 'month', month: '2025-01', score: [], fa: [], volume: [], setter: [] });

    // Invalid month format -> 400
    const badMonthRes = await app.request('/api/walls/xwasi/leaderboard?period=month&month=2025-1');
    expect(badMonthRes.status).toBe(400);

    // Default period=month includes today's UTC month
    const currentMonthRes = await app.request('/api/walls/xwasi/leaderboard');
    expect(currentMonthRes.status).toBe(200);
    const currentMonth = (await currentMonthRes.json()) as { period: string; score: Array<{ nickname: string; score: number }> };
    expect(currentMonth.period).toBe('month');
    expect(currentMonth.score.find((r) => r.nickname === 'ClimberC')?.score).toBe(575);
  });
});
