import { describe, it, expect } from 'vitest';
import { DatabaseSync } from 'node:sqlite';

describe('runtime smoke', () => {
  it('supports built-in node:sqlite in memory', () => {
    const db = new DatabaseSync(':memory:');
    db.exec("CREATE TABLE ping (v TEXT); INSERT INTO ping VALUES ('pong');");
    const row = db.prepare('SELECT v FROM ping').get() as { v: string };
    expect(row.v).toBe('pong');
    db.close();
  });
});
