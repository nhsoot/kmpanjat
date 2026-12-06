export const SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  nickname TEXT NOT NULL UNIQUE COLLATE NOCASE,
  pin_hash TEXT NOT NULL,
  role TEXT NOT NULL CHECK(role IN ('climber', 'admin')) DEFAULT 'climber',
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  expires_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS walls (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  slug TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE TABLE IF NOT EXISTS grades (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  wall_id INTEGER NOT NULL REFERENCES walls(id) ON DELETE CASCADE,
  label TEXT NOT NULL,
  color TEXT NOT NULL,
  rank_order INTEGER NOT NULL,
  is_default INTEGER NOT NULL DEFAULT 0,
  UNIQUE(wall_id, label)
);

CREATE TABLE IF NOT EXISTS wall_snapshots (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  wall_id INTEGER NOT NULL REFERENCES walls(id) ON DELETE CASCADE,
  version INTEGER NOT NULL,
  image_filename TEXT NOT NULL,
  width INTEGER NOT NULL,
  height INTEGER NOT NULL,
  is_active INTEGER NOT NULL DEFAULT 0,
  note TEXT NOT NULL DEFAULT '',
  panel_label TEXT NOT NULL DEFAULT 'Papan 1',
  panel_order INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  UNIQUE(wall_id, version)
);

CREATE TABLE IF NOT EXISTS wall_holds (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  snapshot_id INTEGER NOT NULL REFERENCES wall_snapshots(id) ON DELETE CASCADE,
  x REAL NOT NULL,
  y REAL NOT NULL,
  radius REAL NOT NULL,
  rx REAL,
  ry REAL,
  status TEXT NOT NULL CHECK(status IN ('active', 'removed')) DEFAULT 'active',
  led_index INTEGER,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE TABLE IF NOT EXISTS problems (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  wall_id INTEGER NOT NULL REFERENCES walls(id) ON DELETE CASCADE,
  snapshot_id INTEGER NOT NULL REFERENCES wall_snapshots(id),
  setter_id INTEGER NOT NULL REFERENCES users(id),
  grade_id INTEGER NOT NULL REFERENCES grades(id),
  parent_problem_id INTEGER REFERENCES problems(id),
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  mode TEXT NOT NULL CHECK(mode IN ('normal', 'addon')) DEFAULT 'normal',
  status TEXT NOT NULL CHECK(status IN ('active', 'archived')) DEFAULT 'active',
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE TABLE IF NOT EXISTS problem_holds (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  problem_id INTEGER NOT NULL REFERENCES problems(id) ON DELETE CASCADE,
  hold_id INTEGER NOT NULL REFERENCES wall_holds(id),
  role TEXT NOT NULL CHECK(role IN ('start', 'hand', 'foot', 'top')),
  step_order INTEGER,
  UNIQUE(problem_id, hold_id)
);

CREATE TABLE IF NOT EXISTS attempts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  problem_id INTEGER NOT NULL REFERENCES problems(id) ON DELETE CASCADE,
  user_id INTEGER NOT NULL REFERENCES users(id),
  outcome TEXT NOT NULL CHECK(outcome IN ('try', 'send', 'flash')),
  fell_hold_id INTEGER REFERENCES wall_holds(id),
  note TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE TABLE IF NOT EXISTS problem_watchlist (
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  problem_id INTEGER NOT NULL REFERENCES problems(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  PRIMARY KEY (user_id, problem_id)
);

CREATE INDEX IF NOT EXISTS idx_grades_wall_rank ON grades(wall_id, rank_order);
CREATE INDEX IF NOT EXISTS idx_snapshots_wall_active ON wall_snapshots(wall_id, is_active);
CREATE INDEX IF NOT EXISTS idx_holds_snapshot_status ON wall_holds(snapshot_id, status);
CREATE INDEX IF NOT EXISTS idx_problems_wall_status ON problems(wall_id, status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_attempts_problem_user ON attempts(problem_id, user_id, created_at);
CREATE INDEX IF NOT EXISTS idx_attempts_created ON attempts(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_watchlist_user ON problem_watchlist(user_id, created_at DESC);
`;
