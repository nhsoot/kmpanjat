import type { Context, MiddlewareHandler } from 'hono';
import { getCookie } from 'hono/cookie';
import type { DatabaseSync } from 'node:sqlite';
import { getUserByToken, type AuthUser } from '../services/auth.js';

export const SESSION_COOKIE_NAME = 'kmpanjat_session';

export interface AppVariables {
  user: AuthUser | null;
}

export type AppEnv = {
  Variables: AppVariables;
};

export function extractSessionToken(c: Context): string | null {
  const authHeader = c.req.header('authorization');
  if (authHeader) {
    const match = /^Bearer\s+(.+)$/i.exec(authHeader.trim());
    if (match?.[1]) {
      return match[1].trim();
    }
  }
  const cookieToken = getCookie(c, SESSION_COOKIE_NAME);
  return cookieToken ? cookieToken : null;
}

export function optionalAuth(db: DatabaseSync): MiddlewareHandler<AppEnv> {
  return async (c, next) => {
    const token = extractSessionToken(c);
    const user = token ? getUserByToken(db, token) : null;
    c.set('user', user);
    await next();
  };
}

export function requireAuth(db: DatabaseSync): MiddlewareHandler<AppEnv> {
  return async (c, next) => {
    const token = extractSessionToken(c);
    const user = token ? getUserByToken(db, token) : null;
    if (!user) {
      return c.json({ error: 'Silakan masuk dulu' }, 401);
    }
    c.set('user', user);
    await next();
  };
}

export function requireAdmin(db: DatabaseSync): MiddlewareHandler<AppEnv> {
  return async (c, next) => {
    const token = extractSessionToken(c);
    const user = token ? getUserByToken(db, token) : null;
    if (!user) {
      return c.json({ error: 'Silakan masuk dulu' }, 401);
    }
    if (user.role !== 'admin') {
      return c.json({ error: 'Khusus admin' }, 403);
    }
    c.set('user', user);
    await next();
  };
}
