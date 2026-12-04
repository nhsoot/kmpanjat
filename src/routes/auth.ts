import { Hono, type Context } from 'hono';
import { setCookie, deleteCookie } from 'hono/cookie';
import type { DatabaseSync } from 'node:sqlite';
import {
  AuthError,
  LoginRateLimiter,
  SESSION_TTL_SECONDS,
  loginUser,
  logoutToken,
  registerUser,
} from '../services/auth.js';
import {
  SESSION_COOKIE_NAME,
  extractSessionToken,
  requireAuth,
  type AppEnv,
} from '../middleware/auth.js';

function getClientIp(c: Context): string {
  const cfIp = c.req.header('cf-connecting-ip');
  if (cfIp) return cfIp.trim();
  const xff = c.req.header('x-forwarded-for');
  if (xff) return xff.split(',')[0]!.trim();
  return '127.0.0.1';
}

function isHttpsRequest(c: Context): boolean {
  const proto = c.req.header('x-forwarded-proto')?.split(',')[0]?.trim().toLowerCase();
  return proto === 'https' || c.req.url.startsWith('https://');
}

function setSessionCookie(c: Context, token: string): void {
  setCookie(c, SESSION_COOKIE_NAME, token, {
    httpOnly: true,
    sameSite: 'Lax',
    secure: isHttpsRequest(c),
    path: '/',
    maxAge: SESSION_TTL_SECONDS,
  });
}

export function createAuthRoutes(
  db: DatabaseSync,
  options?: { rateLimiter?: LoginRateLimiter }
): Hono<AppEnv> {
  const router = new Hono<AppEnv>();
  const rateLimiter = options?.rateLimiter ?? new LoginRateLimiter();

  router.post('/register', async (c) => {
    let body: unknown;
    try {
      body = await c.req.json();
    } catch {
      return c.json({ error: 'Body JSON tidak valid' }, 400);
    }
    const payload = (body && typeof body === 'object' ? body : {}) as Record<string, unknown>;
    try {
      const { user, token } = registerUser(
        db,
        typeof payload.nickname === 'string' ? payload.nickname : '',
        typeof payload.pin === 'string' ? payload.pin : ''
      );
      setSessionCookie(c, token);
      return c.json({ user, token }, 201);
    } catch (err) {
      if (err instanceof AuthError) {
        return c.json({ error: err.message }, err.status);
      }
      throw err;
    }
  });

  router.post('/login', async (c) => {
    let body: unknown;
    try {
      body = await c.req.json();
    } catch {
      return c.json({ error: 'Body JSON tidak valid' }, 400);
    }
    const payload = (body && typeof body === 'object' ? body : {}) as Record<string, unknown>;
    try {
      const { user, token } = loginUser(
        db,
        typeof payload.nickname === 'string' ? payload.nickname : '',
        typeof payload.pin === 'string' ? payload.pin : '',
        getClientIp(c),
        rateLimiter
      );
      setSessionCookie(c, token);
      return c.json({ user, token }, 200);
    } catch (err) {
      if (err instanceof AuthError) {
        return c.json({ error: err.message }, err.status);
      }
      throw err;
    }
  });

  router.post('/logout', (c) => {
    const token = extractSessionToken(c);
    if (token) {
      logoutToken(db, token);
    }
    deleteCookie(c, SESSION_COOKIE_NAME, { path: '/', secure: isHttpsRequest(c) });
    return c.json({ ok: true }, 200);
  });

  router.get('/me', requireAuth(db), (c) => {
    return c.json({ user: c.get('user') }, 200);
  });

  return router;
}
