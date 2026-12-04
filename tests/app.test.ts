import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import sharp from 'sharp';
import type { DatabaseSync } from 'node:sqlite';
import { openDatabase } from '../src/db/connection.js';
import { seedDefaults } from '../src/db/seed.js';
import { createApp } from '../src/app.js';

describe('app assembly, static fallback, and end-to-end smoke flow', () => {
  let tmpDir: string;
  let uploadDir: string;
  let publicDir: string;
  let db: DatabaseSync;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'kmp-app-'));
    uploadDir = path.join(tmpDir, 'uploads');
    publicDir = path.join(tmpDir, 'public');
    fs.mkdirSync(uploadDir, { recursive: true });
    fs.mkdirSync(publicDir, { recursive: true });
    fs.writeFileSync(path.join(publicDir, 'index.html'), '<!doctype html><html><body>KMPanjat SPA</body></html>');

    db = openDatabase(':memory:');
    seedDefaults(db, { adminNickname: 'admin', adminPin: '1234' });
  });

  afterEach(() => {
    db.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('serves /api/health with security headers', async () => {
    const app = createApp({ db, uploadDir, publicDir });
    const res = await app.request('/api/health');
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true, db: true, wall_count: 1 });
    expect(res.headers.get('x-content-type-options')).toBe('nosniff');
    expect(res.headers.get('x-frame-options')).toBe('DENY');
  });

  it('returns 400 on malformed percent-encoding and serves PWA manifest & sw.js with proper MIME types', async () => {
    fs.writeFileSync(path.join(publicDir, 'manifest.webmanifest'), '{"name":"KMPAnjat"}');
    fs.writeFileSync(path.join(publicDir, 'sw.js'), 'self.addEventListener("install", () => {});');

    const app = createApp({ db, uploadDir, publicDir });

    const badUrl = await app.request('/%E0%A4%A');
    expect(badUrl.status).toBe(400);
    expect(await badUrl.json()).toEqual({ error: 'Path tidak valid' });

    const manifestRes = await app.request('/manifest.webmanifest');
    expect(manifestRes.status).toBe(200);
    expect(manifestRes.headers.get('content-type')).toContain('application/manifest+json');

    const swRes = await app.request('/sw.js');
    expect(swRes.status).toBe(200);
    expect(swRes.headers.get('content-type')).toContain('application/javascript');
  });

  it('returns JSON 404 for unknown /api/* paths and SPA HTML for non-API routes', async () => {
    const app = createApp({ db, uploadDir, publicDir });

    const api404 = await app.request('/api/does-not-exist');
    expect(api404.status).toBe(404);
    expect(api404.headers.get('content-type')).toContain('application/json');

    const spa = await app.request('/problems/42');
    expect(spa.status).toBe(200);
    expect(spa.headers.get('content-type')).toContain('text/html');
    expect(await spa.text()).toContain('KMPanjat SPA');
  });

  it('completes full end-to-end flow: admin snapshot+holds -> climber problem -> climber2 FA flash -> feed & leaderboard -> upload image', async () => {
    const app = createApp({ db, uploadDir, publicDir });

    const adminLogin = await app.request('/api/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ nickname: 'admin', pin: '1234' }),
    });
    expect(adminLogin.status).toBe(200);
    const adminToken = ((await adminLogin.json()) as { token: string }).token;

    const png = await sharp({
      create: { width: 120, height: 160, channels: 3, background: { r: 30, g: 40, b: 50 } },
    })
      .png()
      .toBuffer();
    const form = new FormData();
    form.append('image', new Blob([new Uint8Array(png)], { type: 'image/png' }), 'xwasi.png');
    form.append('note', 'Initial wall');
    const snapRes = await app.request('/api/walls/xwasi/snapshots', {
      method: 'POST',
      headers: { Authorization: `Bearer ${adminToken}` },
      body: form,
    });
    expect(snapRes.status).toBe(201);
    const snap = ((await snapRes.json()) as { snapshot: { id: number; image_url: string } }).snapshot;

    const holdsRes = await app.request(`/api/snapshots/${snap.id}/holds`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({
        holds: [
          { x: 0.2, y: 0.85, radius: 0.03 },
          { x: 0.75, y: 0.15, radius: 0.03 },
        ],
      }),
    });
    expect(holdsRes.status).toBe(201);
    const holds = ((await holdsRes.json()) as { holds: Array<{ id: number }> }).holds;

    const reg1 = await app.request('/api/auth/register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ nickname: 'SetterNafis', pin: '4321' }),
    });
    expect(reg1.status).toBe(201);
    const setterToken = ((await reg1.json()) as { token: string }).token;

    const probRes = await app.request('/api/walls/xwasi/problems', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${setterToken}` },
      body: JSON.stringify({
        name: 'Warmup Slab',
        holds: [
          { hold_id: holds[0]!.id, role: 'start' },
          { hold_id: holds[1]!.id, role: 'top' },
        ],
      }),
    });
    expect(probRes.status).toBe(201);
    const problemId = ((await probRes.json()) as { problem: { id: number } }).problem.id;

    const reg2 = await app.request('/api/auth/register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ nickname: 'Qinthar', pin: '5678' }),
    });
    expect(reg2.status).toBe(201);
    const climber2Token = ((await reg2.json()) as { token: string }).token;

    const attRes = await app.request(`/api/problems/${problemId}/attempts`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${climber2Token}` },
      body: JSON.stringify({ outcome: 'flash' }),
    });
    expect(attRes.status).toBe(201);
    expect(((await attRes.json()) as { is_fa: boolean }).is_fa).toBe(true);

    const feedRes = await app.request('/api/walls/xwasi/feed?limit=10');
    expect(feedRes.status).toBe(200);
    const feed = ((await feedRes.json()) as { feed: Array<{ nickname: string; is_fa: boolean }> }).feed;
    expect(feed).toHaveLength(1);
    expect(feed[0]).toMatchObject({ nickname: 'Qinthar', is_fa: true });

    const lbRes = await app.request('/api/walls/xwasi/leaderboard?period=month');
    expect(lbRes.status).toBe(200);
    const lb = (await lbRes.json()) as {
      score: Array<{ nickname: string; score: number }>;
      fa: Array<{ nickname: string; fa_count: number }>;
    };
    expect(lb.fa.find((r) => r.nickname === 'Qinthar')?.fa_count).toBe(1);
    expect(lb.score.find((r) => r.nickname === 'Qinthar')?.score).toBe(1150);

    const imgRes = await app.request(snap.image_url);
    expect(imgRes.status).toBe(200);
    expect(imgRes.headers.get('content-type')).toBe('image/webp');
  });
});
