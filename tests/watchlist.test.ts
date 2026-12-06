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
import { createWallProblemRoutes, createProblemRoutes } from '../src/routes/problems.js';
import { createProblemAttemptsRoutes } from '../src/routes/attempts.js';

describe('problem watchlist and personal my_status filters', () => {
  let db: DatabaseSync;
  let uploadDir: string;
  let app: Hono;
  let climberAToken: string;
  let climberBToken: string;
  let prob1Id: number;
  let prob2Id: number;
  let prob3Id: number;

  beforeEach(async () => {
    uploadDir = fs.mkdtempSync(path.join(os.tmpdir(), 'kmp-wl-'));
    db = openDatabase(':memory:');
    seedDefaults(db, { adminNickname: 'admin', adminPin: '1234' });

    app = new Hono();
    app.route('/api/auth', createAuthRoutes(db));
    app.route('/api/walls', createWallRoutes(db, uploadDir));
    app.route('/api/walls', createWallProblemRoutes(db));
    app.route('/api/snapshots', createSnapshotHoldsRoutes(db));
    app.route('/api/problems', createProblemRoutes(db));
    app.route('/api/problems', createProblemAttemptsRoutes(db));

    const adminLogin = await app.request('/api/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ nickname: 'admin', pin: '1234' }),
    });
    const adminToken = ((await adminLogin.json()) as { token: string }).token;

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
    const snapId = ((await snapRes.json()) as { snapshot: { id: number } }).snapshot.id;

    const holdsRes = await app.request(`/api/snapshots/${snapId}/holds`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({
        holds: [
          { x: 0.2, y: 0.8, radius: 0.03 },
          { x: 0.8, y: 0.2, radius: 0.03 },
        ],
      }),
    });
    const holdIds = ((await holdsRes.json()) as { holds: Array<{ id: number }> }).holds.map((h) => h.id);

    async function makeProb(name: string): Promise<number> {
      const res = await app.request('/api/walls/xwasi/problems', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
        body: JSON.stringify({
          name,
          holds: [
            { hold_id: holdIds[0], role: 'start' },
            { hold_id: holdIds[1], role: 'top' },
          ],
        }),
      });
      return ((await res.json()) as { problem: { id: number } }).problem.id;
    }

    prob1Id = await makeProb('Jalur Satu');
    prob2Id = await makeProb('Jalur Dua');
    prob3Id = await makeProb('Jalur Tiga');
  });

  afterEach(() => {
    db.close();
    fs.rmSync(uploadDir, { recursive: true, force: true });
  });

  it('requires auth for watchlist mutations and returns safe defaults for guests', async () => {
    const postAnon = await app.request(`/api/problems/${prob1Id}/watchlist`, { method: 'POST' });
    expect(postAnon.status).toBe(401);

    const delAnon = await app.request(`/api/problems/${prob1Id}/watchlist`, { method: 'DELETE' });
    expect(delAnon.status).toBe(401);

    const listAnon = await app.request('/api/walls/xwasi/problems');
    expect(listAnon.status).toBe(200);
    const listData = (await listAnon.json()) as {
      problems: Array<{ id: number; in_watchlist: boolean; my_status: string | null }>;
    };
    expect(listData.problems).toHaveLength(3);
    expect(listData.problems.every((p) => p.in_watchlist === false && p.my_status === null)).toBe(true);

    const wlAnon = await app.request('/api/walls/xwasi/problems?watchlist=1');
    expect(wlAnon.status).toBe(200);
    expect(((await wlAnon.json()) as { problems: unknown[] }).problems).toEqual([]);
  });

  it('adds, deduplicates, isolates per user, and removes watchlist entries', async () => {
    const add1 = await app.request(`/api/problems/${prob1Id}/watchlist`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${climberAToken}` },
    });
    expect(add1.status).toBe(200);
    expect(await add1.json()).toEqual({ in_watchlist: true });

    // Idempotent duplicate add
    const addDup = await app.request(`/api/problems/${prob1Id}/watchlist`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${climberAToken}` },
    });
    expect(addDup.status).toBe(200);

    // Detail reflects in_watchlist for A, false for B
    const detailA = await app.request(`/api/problems/${prob1Id}`, {
      headers: { Authorization: `Bearer ${climberAToken}` },
    });
    expect(((await detailA.json()) as { problem: { in_watchlist: boolean } }).problem.in_watchlist).toBe(true);

    const detailB = await app.request(`/api/problems/${prob1Id}`, {
      headers: { Authorization: `Bearer ${climberBToken}` },
    });
    expect(((await detailB.json()) as { problem: { in_watchlist: boolean } }).problem.in_watchlist).toBe(false);

    // Filter watchlist=1 returns only prob1 for A and empty for B
    const listA = await app.request('/api/walls/xwasi/problems?watchlist=1', {
      headers: { Authorization: `Bearer ${climberAToken}` },
    });
    const idsA = ((await listA.json()) as { problems: Array<{ id: number }> }).problems.map((p) => p.id);
    expect(idsA).toEqual([prob1Id]);

    const listB = await app.request('/api/walls/xwasi/problems?watchlist=1', {
      headers: { Authorization: `Bearer ${climberBToken}` },
    });
    expect(((await listB.json()) as { problems: unknown[] }).problems).toEqual([]);

    // Remove from watchlist
    const delA = await app.request(`/api/problems/${prob1Id}/watchlist`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${climberAToken}` },
    });
    expect(delA.status).toBe(200);
    expect(await delA.json()).toEqual({ in_watchlist: false });

    const listAfter = await app.request('/api/walls/xwasi/problems?watchlist=1', {
      headers: { Authorization: `Bearer ${climberAToken}` },
    });
    expect(((await listAfter.json()) as { problems: unknown[] }).problems).toEqual([]);
  });

  it('returns 404 on unknown problem id and 400 on invalid id for POST/DELETE watchlist', async () => {
    const postUnknown = await app.request('/api/problems/99999/watchlist', {
      method: 'POST',
      headers: { Authorization: `Bearer ${climberAToken}` },
    });
    expect(postUnknown.status).toBe(404);

    const delUnknown = await app.request('/api/problems/99999/watchlist', {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${climberAToken}` },
    });
    expect(delUnknown.status).toBe(404);

    const postBad = await app.request('/api/problems/abc/watchlist', {
      method: 'POST',
      headers: { Authorization: `Bearer ${climberAToken}` },
    });
    expect(postBad.status).toBe(400);

    const delBad = await app.request('/api/problems/0/watchlist', {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${climberAToken}` },
    });
    expect(delBad.status).toBe(400);
  });

  it('computes my_status (flashed/sent/tried/null) and filters unsent=1 accurately', async () => {
    // prob1: flash, prob2: try then send, prob3: try only
    await app.request(`/api/problems/${prob1Id}/attempts`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${climberAToken}` },
      body: JSON.stringify({ outcome: 'flash' }),
    });
    await app.request(`/api/problems/${prob2Id}/attempts`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${climberAToken}` },
      body: JSON.stringify({ outcome: 'try' }),
    });
    await app.request(`/api/problems/${prob2Id}/attempts`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${climberAToken}` },
      body: JSON.stringify({ outcome: 'send' }),
    });
    await app.request(`/api/problems/${prob3Id}/attempts`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${climberAToken}` },
      body: JSON.stringify({ outcome: 'try' }),
    });

    const listRes = await app.request('/api/walls/xwasi/problems', {
      headers: { Authorization: `Bearer ${climberAToken}` },
    });
    const byId = new Map(
      ((await listRes.json()) as { problems: Array<{ id: number; my_status: string | null }> }).problems.map(
        (p) => [p.id, p.my_status]
      )
    );
    expect(byId.get(prob1Id)).toBe('flashed');
    expect(byId.get(prob2Id)).toBe('sent');
    expect(byId.get(prob3Id)).toBe('tried');

    // unsent=1 keeps prob3 (tried), excludes prob1 (flashed) and prob2 (sent)
    const unsentRes = await app.request('/api/walls/xwasi/problems?unsent=1', {
      headers: { Authorization: `Bearer ${climberAToken}` },
    });
    const unsentIds = ((await unsentRes.json()) as { problems: Array<{ id: number }> }).problems.map(
      (p) => p.id
    );
    expect(unsentIds).toEqual([prob3Id]);

    // Combined watchlist=1&unsent=1 intersects both filters
    await app.request(`/api/problems/${prob1Id}/watchlist`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${climberAToken}` },
    });
    await app.request(`/api/problems/${prob3Id}/watchlist`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${climberAToken}` },
    });
    const combinedRes = await app.request('/api/walls/xwasi/problems?watchlist=1&unsent=1', {
      headers: { Authorization: `Bearer ${climberAToken}` },
    });
    const combinedIds = ((await combinedRes.json()) as { problems: Array<{ id: number }> }).problems.map(
      (p) => p.id
    );
    expect(combinedIds).toEqual([prob3Id]);
  });
});
