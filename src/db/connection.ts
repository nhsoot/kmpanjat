import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { SCHEMA_SQL } from './schema.js';

export function openDatabase(dbPath: string): DatabaseSync {
  if (dbPath !== ':memory:') {
    fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  }

  const db = new DatabaseSync(dbPath);
  if (dbPath !== ':memory:') {
    db.exec('PRAGMA busy_timeout = 5000;');
    db.exec('PRAGMA journal_mode = WAL;');
  }
  db.exec('PRAGMA foreign_keys = ON;');
  db.exec(SCHEMA_SQL);

  // Additive column migrations for existing databases
  const holdCols = db.prepare('PRAGMA table_info(wall_holds)').all() as Array<{ name: string }>;
  if (!holdCols.some((c) => c.name === 'rx')) {
    db.exec('ALTER TABLE wall_holds ADD COLUMN rx REAL');
  }
  if (!holdCols.some((c) => c.name === 'ry')) {
    db.exec('ALTER TABLE wall_holds ADD COLUMN ry REAL');
  }

  const snapCols = db.prepare('PRAGMA table_info(wall_snapshots)').all() as Array<{ name: string }>;
  if (!snapCols.some((c) => c.name === 'panel_label')) {
    db.exec("ALTER TABLE wall_snapshots ADD COLUMN panel_label TEXT NOT NULL DEFAULT 'Papan 1'");
  }
  if (!snapCols.some((c) => c.name === 'panel_order')) {
    db.exec('ALTER TABLE wall_snapshots ADD COLUMN panel_order INTEGER NOT NULL DEFAULT 1');
  }

  return db;
}
