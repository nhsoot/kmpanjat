export type UserRole = 'climber' | 'admin';

export interface AuthUser {
  id: number;
  nickname: string;
  role: UserRole;
}

export interface Wall {
  id: number;
  slug: string;
  name: string;
  description: string;
  created_at: string;
}

export interface WallSnapshot {
  id: number;
  wall_id: number;
  version: number;
  image_filename: string;
  image_url: string;
  width: number;
  height: number;
  is_active: boolean;
  note: string;
  panel_label: string;
  panel_order: number;
  hold_count?: number;
  created_at?: string;
}

export interface Grade {
  id: number;
  wall_id: number;
  label: string;
  color: string;
  rank_order: number;
  is_default: boolean;
}

export interface WallHold {
  id: number;
  snapshot_id: number;
  x: number;
  y: number;
  radius: number;
  rx?: number | null;
  ry?: number | null;
  status: 'active' | 'removed';
  led_index: number | null;
  created_at?: string;
}

export type HoldRole = 'start' | 'hand' | 'foot' | 'top';
export type ProblemMode = 'normal' | 'addon';
export type AttemptOutcome = 'try' | 'send' | 'flash';
export type MyProblemStatus = 'flashed' | 'sent' | 'tried' | null;

export interface ProblemHold {
  hold_id: number;
  snapshot_id?: number;
  panel_label?: string;
  x: number;
  y: number;
  radius: number;
  rx?: number | null;
  ry?: number | null;
  status: 'active' | 'removed';
  role: HoldRole;
  step_order: number | null;
}

export interface FaUser {
  id: number;
  nickname: string;
  created_at: string;
}

export interface ProblemPreviewHold {
  x: number;
  y: number;
  radius: number;
  rx: number | null;
  ry: number | null;
  role: HoldRole;
}

export interface ProblemPreview {
  image_url: string;
  width: number;
  height: number;
  panel_label: string;
  panel_count: number;
  holds: ProblemPreviewHold[];
}

export interface ProblemSummary {
  id: number;
  wall_id: number;
  wall_slug: string;
  snapshot_id: number;
  parent_problem_id: number | null;
  name: string;
  description: string;
  mode: ProblemMode;
  status: 'active' | 'archived';
  created_at: string;
  setter: { id: number; nickname: string };
  grade: { id: number; label: string; color: string; rank_order: number };
  missing_hold_count: number;
  is_snapshot_outdated: boolean;
  send_count: number;
  try_count: number;
  fa_user: FaUser | null;
  preview?: ProblemPreview;
  in_watchlist?: boolean;
  my_status?: MyProblemStatus;
}

export interface ProblemDetail extends ProblemSummary {
  snapshot: WallSnapshot;
  snapshots?: Array<WallSnapshot & { hold_count?: number }>;
  parent_problem: { id: number; name: string } | null;
  remixes: Array<{ id: number; name: string }>;
  holds: ProblemHold[];
  holds_locked?: boolean;
  my_attempts: {
    count: number;
    has_sent: boolean;
    has_flashed: boolean;
    outcomes: AttemptOutcome[];
  } | null;
}

export interface WallDetailResponse {
  wall: Wall;
  active_snapshot: WallSnapshot | null;
  active_snapshots?: WallSnapshot[];
  snapshots: WallSnapshot[];
  grades: Grade[];
  holds: WallHold[];
}

export interface FeedItem {
  id: number;
  problem_id: number;
  problem_name: string;
  grade_label: string;
  grade_color: string;
  user_id: number;
  nickname: string;
  outcome: AttemptOutcome;
  fell_hold_id: number | null;
  note: string;
  created_at: string;
  is_fa: boolean;
}

export interface LeaderboardScoreEntry {
  user_id: number;
  nickname: string;
  score: number;
  sends: number;
  flashes: number;
}

export interface LeaderboardFaEntry {
  user_id: number;
  nickname: string;
  fa_count: number;
}

export interface LeaderboardVolumeEntry {
  user_id: number;
  nickname: string;
  sends: number;
}

export interface LeaderboardSetterEntry {
  user_id: number;
  nickname: string;
  unique_climbers: number;
  problems_set: number;
}

export interface LeaderboardResponse {
  period: 'month' | 'all';
  month: string;
  score: LeaderboardScoreEntry[];
  fa: LeaderboardFaEntry[];
  volume: LeaderboardVolumeEntry[];
  setter: LeaderboardSetterEntry[];
}
