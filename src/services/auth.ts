import type { DatabaseSync } from 'node:sqlite';
import { z } from 'zod';
import { generateToken, hashPin, sha256Hex, verifyPin } from './crypto.js';

export const SESSION_TTL_SECONDS = 2592000; // 30 days

export interface AuthUser {
  id: number;
  nickname: string;
  role: 'climber' | 'admin';
}

export class AuthError extends Error {
  readonly status: 400 | 401 | 403 | 409 | 429;
  constructor(status: 400 | 401 | 403 | 409 | 429, message: string) {
    super(message);
    this.name = 'AuthError';
    this.status = status;
  }
}

export const registerSchema = z.object({
  nickname: z
    .string()
    .transform((v) => v.trim())
    .refine((v) => v.length >= 2 && v.length <= 24, 'Nickname harus 2–24 karakter')
    .refine((v) => /^[a-zA-Z0-9_ -]+$/.test(v), 'Nickname hanya boleh huruf, angka, spasi, _ atau -'),
  pin: z.string().regex(/^\d{4}$/, 'PIN harus tepat 4 digit angka'),
});

export const loginSchema = z.object({
  nickname: z.string().transform((v) => v.trim()).refine((v) => v.length > 0, 'Nickname wajib diisi'),
  pin: z.string().regex(/^\d{4}$/, 'PIN harus tepat 4 digit angka'),
});

export class LoginRateLimiter {
  private readonly maxFailures: number;
  private readonly windowMs: number;
  private readonly maxEntries: number;
  private readonly now: () => number;
  private readonly store: Map<string, number[]>;

  constructor(options?: {
    maxFailures?: number;
    windowMs?: number;
    maxEntries?: number;
    now?: () => number;
    store?: Map<string, number[]>;
  }) {
    this.maxFailures = options?.maxFailures ?? 10;
    this.windowMs = options?.windowMs ?? 5 * 60 * 1000;
    this.maxEntries = options?.maxEntries ?? 2000;
    this.now = options?.now ?? (() => Date.now());
    this.store = options?.store ?? new Map();
  }

  private key(ip: string, nickname: string): string {
    return `${ip}::${nickname.trim().toLowerCase()}`;
  }

  private prune(key: string): number[] {
    const cutoff = this.now() - this.windowMs;
    const entries = (this.store.get(key) ?? []).filter((ts) => ts > cutoff);
    if (entries.length === 0) {
      this.store.delete(key);
    } else {
      this.store.set(key, entries);
    }
    return entries;
  }

  private sweepStale(): void {
    const cutoff = this.now() - this.windowMs;
    for (const [k, list] of this.store.entries()) {
      const fresh = list.filter((ts) => ts > cutoff);
      if (fresh.length === 0) {
        this.store.delete(k);
      } else {
        this.store.set(k, fresh);
      }
    }
    while (this.store.size > this.maxEntries) {
      const oldestKey = this.store.keys().next().value;
      if (oldestKey === undefined) break;
      this.store.delete(oldestKey);
    }
  }

  isBlocked(ip: string, nickname: string): boolean {
    return this.prune(this.key(ip, nickname)).length >= this.maxFailures;
  }

  recordFailure(ip: string, nickname: string): void {
    const k = this.key(ip, nickname);
    const entries = this.prune(k);
    entries.push(this.now());
    this.store.set(k, entries);
    if (this.store.size > this.maxEntries) {
      this.sweepStale();
    }
  }

  clear(ip: string, nickname: string): void {
    this.store.delete(this.key(ip, nickname));
  }
}

function createSession(db: DatabaseSync, userId: number): string {
  const token = generateToken();
  const tokenHash = sha256Hex(token);
  const expiresAt = new Date(Date.now() + SESSION_TTL_SECONDS * 1000).toISOString();
  db.prepare('INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (?, ?, ?)').run(
    tokenHash,
    userId,
    expiresAt
  );
  return token;
}

export function registerUser(
  db: DatabaseSync,
  rawNickname: string,
  rawPin: string
): { user: AuthUser; token: string } {
  const parsed = registerSchema.safeParse({ nickname: rawNickname, pin: rawPin });
  if (!parsed.success) {
    throw new AuthError(400, parsed.error.issues[0]?.message ?? 'Data tidak valid');
  }
  const { nickname, pin } = parsed.data;

  const existing = db.prepare('SELECT id FROM users WHERE nickname = ?').get(nickname) as
    | { id: number }
    | undefined;
  if (existing) {
    throw new AuthError(409, 'Nickname sudah dipakai, pilih nama lain');
  }

  const pinHash = hashPin(pin);
  const result = db
    .prepare("INSERT INTO users (nickname, pin_hash, role) VALUES (?, ?, 'climber')")
    .run(nickname, pinHash);

  const userId = Number(result.lastInsertRowid);
  const user: AuthUser = { id: userId, nickname, role: 'climber' };
  const token = createSession(db, userId);
  return { user, token };
}

export function loginUser(
  db: DatabaseSync,
  rawNickname: string,
  rawPin: string,
  ip: string,
  rateLimiter: LoginRateLimiter
): { user: AuthUser; token: string } {
  const nicknameTrimmed = typeof rawNickname === 'string' ? rawNickname.trim() : '';
  if (rateLimiter.isBlocked(ip, nicknameTrimmed)) {
    throw new AuthError(429, 'Terlalu banyak percobaan login gagal. Coba lagi dalam 5 menit.');
  }

  const parsed = loginSchema.safeParse({ nickname: rawNickname, pin: rawPin });
  if (!parsed.success) {
    throw new AuthError(400, parsed.error.issues[0]?.message ?? 'Data login tidak valid');
  }

  const row = db
    .prepare('SELECT id, nickname, pin_hash, role FROM users WHERE nickname = ?')
    .get(parsed.data.nickname) as
    | { id: number; nickname: string; pin_hash: string; role: 'climber' | 'admin' }
    | undefined;

  if (!row || !verifyPin(parsed.data.pin, row.pin_hash)) {
    rateLimiter.recordFailure(ip, parsed.data.nickname);
    throw new AuthError(401, 'Nickname atau PIN salah');
  }

  rateLimiter.clear(ip, parsed.data.nickname);
  const user: AuthUser = { id: row.id, nickname: row.nickname, role: row.role };
  const token = createSession(db, row.id);
  return { user, token };
}

export function getUserByToken(db: DatabaseSync, token: string): AuthUser | null {
  if (!token) return null;
  const tokenHash = sha256Hex(token);
  const nowIso = new Date().toISOString();
  const row = db
    .prepare(
      `SELECT u.id, u.nickname, u.role
       FROM sessions s
       JOIN users u ON u.id = s.user_id
       WHERE s.token_hash = ? AND s.expires_at > ?`
    )
    .get(tokenHash, nowIso) as AuthUser | undefined;

  return row ?? null;
}

export function logoutToken(db: DatabaseSync, token: string): void {
  if (!token) return;
  const tokenHash = sha256Hex(token);
  db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(tokenHash);
}
