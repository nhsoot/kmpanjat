import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { Hono } from 'hono';
import type { DatabaseSync } from 'node:sqlite';
import { openDatabase } from '../src/db/connection.js';
import { seedDefaults } from '../src/db/seed.js';
import { createAuthRoutes } from '../src/routes/auth.js';
import { requireAdmin } from '../src/middleware/auth.js';
import { LoginRateLimiter } from '../src/services/auth.js';

describe('auth routes and middleware', () => {
  let db: DatabaseSync;
  let app: Hono;

  beforeEach(() => {
    db = openDatabase(':memory:');
    seedDefaults(db, { adminNickname: 'admin', adminPin: '1234' });
    app = new Hono();
    app.route('/api/auth', createAuthRoutes(db));
    app.get('/api/admin-check', requireAdmin(db), (c) => c.json({ ok: true }));
  });

  afterEach(() => {
    db.close();
  });

  it('registers a valid climber, sets HttpOnly cookie, and returns token', async () => {
    const res = await app.request('/api/auth/register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ nickname: 'Nafis', pin: '4321' }),
    });

    expect(res.status).toBe(201);
    const setCookie = res.headers.get('set-cookie') ?? '';
    expect(setCookie).toContain('kmpanjat_session=');
    expect(setCookie).toContain('HttpOnly');

    const body = (await res.json()) as {
      user: { id: number; nickname: string; role: string };
      token: string;
    };
    expect(body.user.nickname).toBe('Nafis');
    expect(body.user.role).toBe('climber');
    expect(typeof body.user.id).toBe('number');
    expect(typeof body.token).toBe('string');
    expect(body.token.length).toBeGreaterThanOrEqual(32);
  });

  it('rejects duplicate nickname case-insensitively with 409', async () => {
    await app.request('/api/auth/register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ nickname: 'Nafis', pin: '4321' }),
    });

    const dup = await app.request('/api/auth/register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ nickname: 'nafis', pin: '9999' }),
    });

    expect(dup.status).toBe(409);
  });

  it('rejects invalid PIN formats with 400 and allows 4-6 digit PINs', async () => {
    for (const badPin of ['12a4', '123', '1234567']) {
      const res = await app.request('/api/auth/register', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ nickname: 'Climber1', pin: badPin }),
      });
      expect(res.status).toBe(400);
    }

    const sixDigit = await app.request('/api/auth/register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ nickname: 'Climber6', pin: '000789' }),
    });
    expect(sixDigit.status).toBe(201);
  });

  it('logs in with right PIN and returns 401 on wrong PIN', async () => {
    await app.request('/api/auth/register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ nickname: 'Qinthar', pin: '2468' }),
    });

    const bad = await app.request('/api/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ nickname: 'Qinthar', pin: '0000' }),
    });
    expect(bad.status).toBe(401);

    const ok = await app.request('/api/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ nickname: 'qinthar', pin: '2468' }),
    });
    expect(ok.status).toBe(200);
    const body = (await ok.json()) as { user: { nickname: string }; token: string };
    expect(body.user.nickname).toBe('Qinthar');
    expect(ok.headers.get('set-cookie')).toContain('kmpanjat_session=');
  });

  it('rate limits after 10 failed login attempts and returns 429 on 11th', async () => {
    await app.request('/api/auth/register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ nickname: 'Silva', pin: '5678' }),
    });

    for (let i = 0; i < 10; i++) {
      const res = await app.request('/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-forwarded-for': '203.0.113.10' },
        body: JSON.stringify({ nickname: 'Silva', pin: '9999' }),
      });
      expect(res.status).toBe(401);
    }

    const blocked = await app.request('/api/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-forwarded-for': '203.0.113.10' },
      body: JSON.stringify({ nickname: 'Silva', pin: '5678' }),
    });
    expect(blocked.status).toBe(429);
  });

  it('authenticates GET /api/auth/me via Cookie or Bearer token and returns 401 without credentials', async () => {
    const anon = await app.request('/api/auth/me');
    expect(anon.status).toBe(401);

    const reg = await app.request('/api/auth/register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ nickname: 'Budi', pin: '1122' }),
    });
    const cookiePair = (reg.headers.get('set-cookie') ?? '').split(';')[0];
    const { token } = (await reg.json()) as { token: string };

    const viaCookie = await app.request('/api/auth/me', {
      headers: { Cookie: cookiePair },
    });
    expect(viaCookie.status).toBe(200);
    expect(((await viaCookie.json()) as { user: { nickname: string } }).user.nickname).toBe('Budi');

    const viaBearer = await app.request('/api/auth/me', {
      headers: { Authorization: `Bearer ${token}` },
    });
    expect(viaBearer.status).toBe(200);
    expect(((await viaBearer.json()) as { user: { nickname: string } }).user.nickname).toBe('Budi');
  });

  it('logs out, deletes session row, clears cookie, and invalidates subsequent /me', async () => {
    const reg = await app.request('/api/auth/register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ nickname: 'Andi', pin: '3344' }),
    });
    const { token } = (await reg.json()) as { token: string };

    const logout = await app.request('/api/auth/logout', {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
    });
    expect(logout.status).toBe(200);
    expect(logout.headers.get('set-cookie')).toContain('Max-Age=0');

    const sessionsCount = (db.prepare('SELECT COUNT(*) AS c FROM sessions').get() as { c: number }).c;
    expect(sessionsCount).toBe(0);

    const meAfter = await app.request('/api/auth/me', {
      headers: { Authorization: `Bearer ${token}` },
    });
    expect(meAfter.status).toBe(401);
  });

  it('requireAdmin returns 403 for climber and 200 for admin', async () => {
    const climberReg = await app.request('/api/auth/register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ nickname: 'ClimberBiasa', pin: '1111' }),
    });
    const { token: climberToken } = (await climberReg.json()) as { token: string };

    const climberCheck = await app.request('/api/admin-check', {
      headers: { Authorization: `Bearer ${climberToken}` },
    });
    expect(climberCheck.status).toBe(403);

    const adminLogin = await app.request('/api/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ nickname: 'admin', pin: '1234' }),
    });
    const { token: adminToken } = (await adminLogin.json()) as { token: string };

    const adminCheck = await app.request('/api/admin-check', {
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    expect(adminCheck.status).toBe(200);
  });

  it('sets Secure cookie flag when behind HTTPS proxy (x-forwarded-proto: https) and sweeps stale rate-limiter keys', async () => {
    const resHttps = await app.request('/api/auth/register', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-forwarded-proto': 'https',
      },
      body: JSON.stringify({ nickname: 'HttpsUser', pin: '4321' }),
    });
    expect(resHttps.status).toBe(201);
    expect(resHttps.headers.get('set-cookie')).toContain('Secure');

    let nowMs = 1_000_000;
    const store = new Map<string, number[]>();
    const limiter = new LoginRateLimiter({
      maxFailures: 10,
      windowMs: 60_000,
      now: () => nowMs,
      store,
      maxEntries: 50,
    });

    for (let i = 0; i < 60; i++) {
      limiter.recordFailure(`10.0.0.${i}`, `user${i}`);
      nowMs += 2000;
    }
    expect(store.size).toBeLessThanOrEqual(50);
  });
});
