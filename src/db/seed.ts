import crypto from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';

export function hashPin(pin: string): string {
  const salt = crypto.randomBytes(16);
  const hash = crypto.scryptSync(pin, salt, 64);
  return `${salt.toString('hex')}:${hash.toString('hex')}`;
}

export function verifyPin(pin: string, stored: string): boolean {
  const parts = stored.split(':');
  if (parts.length !== 2) return false;
  const [saltHex, hashHex] = parts;
  if (!saltHex || !hashHex) return false;
  const salt = Buffer.from(saltHex, 'hex');
  const expected = Buffer.from(hashHex, 'hex');
  const actual = crypto.scryptSync(pin, salt, expected.length);
  return actual.length === expected.length && crypto.timingSafeEqual(actual, expected);
}

export interface SeedOptions {
  adminNickname: string;
  adminPin: string;
}

const DEFAULT_GRADES: Array<{ label: string; color: string; rank_order: number; is_default: number }> = [
  { label: 'Unrated (?)', color: '#94a3b8', rank_order: 0, is_default: 1 },
  { label: 'Pemanasan', color: '#22c55e', rank_order: 1, is_default: 0 },
  { label: 'Enak', color: '#38bdf8', rank_order: 2, is_default: 0 },
  { label: 'Pedes', color: '#facc15', rank_order: 3, is_default: 0 },
  { label: 'Jari Nangis', color: '#f97316', rank_order: 4, is_default: 0 },
  { label: 'Mustahil', color: '#ef4444', rank_order: 5, is_default: 0 },
];

export function seedDefaults(db: DatabaseSync, options: SeedOptions): void {
  db.prepare(
    `INSERT OR IGNORE INTO walls (slug, name, description)
     VALUES ('xwasi', 'Boulder XWASI', 'Dinding boulder Kampus XWASI Telkom')`
  ).run();

  const wall = db.prepare("SELECT id FROM walls WHERE slug = 'xwasi'").get() as { id: number };

  const insertGrade = db.prepare(
    `INSERT OR IGNORE INTO grades (wall_id, label, color, rank_order, is_default)
     VALUES (?, ?, ?, ?, ?)`
  );
  for (const grade of DEFAULT_GRADES) {
    insertGrade.run(wall.id, grade.label, grade.color, grade.rank_order, grade.is_default);
  }

  const existingAdmin = db
    .prepare('SELECT id FROM users WHERE nickname = ?')
    .get(options.adminNickname) as { id: number } | undefined;

  if (!existingAdmin) {
    db.prepare(
      `INSERT OR IGNORE INTO users (nickname, pin_hash, role)
       VALUES (?, ?, 'admin')`
    ).run(options.adminNickname, hashPin(options.adminPin));
  }
}
