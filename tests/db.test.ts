import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, it, expect } from 'vitest';
import { openDatabase } from '../src/db/connection.js';
import { seedDefaults } from '../src/db/seed.js';

describe('database schema and seed', () => {
  it('creates all 10 tables on openDatabase(":memory:")', () => {
    const db = openDatabase(':memory:');
    const rows = db
      .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name")
      .all() as Array<{ name: string }>;
    const names = rows.map((r) => r.name);
    expect(names).toEqual([
      'attempts',
      'grades',
      'problem_holds',
      'problem_watchlist',
      'problems',
      'sessions',
      'users',
      'wall_holds',
      'wall_snapshots',
      'walls',
    ]);
    db.close();
  });

  it('enables PRAGMA foreign_keys = 1', () => {
    const db = openDatabase(':memory:');
    const row = db.prepare('PRAGMA foreign_keys').get() as { foreign_keys: number };
    expect(row.foreign_keys).toBe(1);
    db.close();
  });

  it('seeds xwasi wall, 6 default grades, and admin user with hashed PIN', () => {
    const db = openDatabase(':memory:');
    seedDefaults(db, { adminNickname: 'admin', adminPin: '1234' });

    const wall = db.prepare("SELECT id, slug, name FROM walls WHERE slug = 'xwasi'").get() as
      | { id: number; slug: string; name: string }
      | undefined;
    expect(wall).toBeDefined();
    expect(wall?.slug).toBe('xwasi');

    const grades = db
      .prepare('SELECT label, rank_order, is_default FROM grades WHERE wall_id = ? ORDER BY rank_order ASC')
      .all(wall!.id) as Array<{ label: string; rank_order: number; is_default: number }>;
    expect(grades).toHaveLength(6);
    expect(grades[0]).toMatchObject({ label: 'Unrated (?)', rank_order: 0, is_default: 1 });
    expect(grades.map((g) => g.label)).toEqual([
      'Unrated (?)',
      'Pemanasan',
      'Enak',
      'Pedes',
      'Jari Nangis',
      'Mustahil',
    ]);

    const admin = db.prepare("SELECT id, nickname, pin_hash, role FROM users WHERE role = 'admin'").get() as
      | { id: number; nickname: string; pin_hash: string; role: string }
      | undefined;
    expect(admin).toBeDefined();
    expect(admin?.nickname).toBe('admin');
    expect(admin?.pin_hash).not.toBe('1234');
    expect(admin?.pin_hash).toMatch(/^[a-f0-9]{32}:[a-f0-9]{128}$/);
    db.close();
  });

  it('is idempotent when seedDefaults is called twice', () => {
    const db = openDatabase(':memory:');
    seedDefaults(db, { adminNickname: 'admin', adminPin: '1234' });
    seedDefaults(db, { adminNickname: 'admin', adminPin: '1234' });

    const wallCount = (db.prepare('SELECT COUNT(*) AS c FROM walls').get() as { c: number }).c;
    const gradeCount = (db.prepare('SELECT COUNT(*) AS c FROM grades').get() as { c: number }).c;
    const adminCount = (db.prepare("SELECT COUNT(*) AS c FROM users WHERE role = 'admin'").get() as { c: number }).c;

    expect(wallCount).toBe(1);
    expect(gradeCount).toBe(6);
    expect(adminCount).toBe(1);
    db.close();
  });

  it('sets PRAGMA busy_timeout = 5000 on file-backed databases', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'kmp-db-test-'));
    const tmpDbPath = path.join(tmpDir, 'test.db');
    const db = openDatabase(tmpDbPath);
    try {
      const row = db.prepare('PRAGMA busy_timeout').get() as { timeout: number };
      expect(row.timeout).toBe(5000);
    } finally {
      db.close();
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
