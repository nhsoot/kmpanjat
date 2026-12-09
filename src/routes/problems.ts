import { Hono } from 'hono';
import type { DatabaseSync } from 'node:sqlite';
import { z } from 'zod';
import { optionalAuth, requireAuth, type AppEnv } from '../middleware/auth.js';

const problemHoldInputSchema = z.object({
  hold_id: z.number().int().positive(),
  role: z.enum(['start', 'hand', 'foot', 'top']),
  step_order: z.number().int().positive().nullable().optional(),
});

const createProblemSchema = z.object({
  name: z
    .string()
    .transform((s) => s.trim())
    .refine((s) => s.length >= 1 && s.length <= 80, 'Nama jalur 1–80 karakter'),
  description: z
    .string()
    .transform((s) => s.trim().slice(0, 500))
    .optional()
    .default(''),
  grade_id: z.number().int().positive().optional(),
  snapshot_id: z.number().int().positive().optional(),
  parent_problem_id: z.number().int().positive().nullable().optional(),
  mode: z.enum(['normal', 'addon']).optional().default('normal'),
  holds: z.array(problemHoldInputSchema).min(2, 'Minimal 2 hold untuk membuat jalur').max(100),
});

const patchProblemSchema = z
  .object({
    name: z
      .string()
      .transform((s) => s.trim())
      .refine((s) => s.length >= 1 && s.length <= 80, 'Nama jalur 1–80 karakter')
      .optional(),
    description: z
      .string()
      .transform((s) => s.trim().slice(0, 500))
      .optional(),
    grade_id: z.number().int().positive().optional(),
    status: z.enum(['active', 'archived']).optional(),
    mode: z.enum(['normal', 'addon']).optional(),
    holds: z.array(problemHoldInputSchema).min(2, 'Minimal 2 hold untuk membuat jalur').max(100).optional(),
  })
  .refine((val) => Object.keys(val).length > 0, 'Minimal 1 field untuk diperbarui');

interface ProblemRow {
  id: number;
  wall_id: number;
  wall_slug: string;
  snapshot_id: number;
  setter_id: number;
  setter_nickname: string;
  grade_id: number;
  grade_label: string;
  grade_color: string;
  grade_rank_order: number;
  parent_problem_id: number | null;
  name: string;
  description: string;
  mode: 'normal' | 'addon';
  status: 'active' | 'archived';
  created_at: string;
  snapshot_version: number;
  snapshot_filename: string;
  snapshot_width: number;
  snapshot_height: number;
  snapshot_is_active: number;
  snapshot_panel_label: string;
  snapshot_panel_order: number;
  outdated_snapshot_count: number;
  missing_hold_count: number;
  send_count: number;
  try_count: number;
  fa_user_id?: number | null;
  fa_nickname?: string | null;
  fa_created_at?: string | null;
}

type ProblemHoldInput = z.infer<typeof problemHoldInputSchema>;

function validateProblemHolds(
  db: DatabaseSync,
  wallId: number,
  mode: 'normal' | 'addon',
  holds: ProblemHoldInput[],
  explicitSnapshotId?: number
): { ok: true; targetSnapshotId: number } | { ok: false; error: string } {
  const holdIds = holds.map((h) => h.hold_id);
  if (new Set(holdIds).size !== holdIds.length) {
    return { ok: false, error: 'Hold duplikat dalam satu jalur tidak diizinkan' };
  }

  const hasStart = holds.some((h) => h.role === 'start');
  const hasTop = holds.some((h) => h.role === 'top');
  if (!hasStart || !hasTop) {
    return { ok: false, error: 'Jalur wajib memiliki minimal 1 hold Start dan 1 hold Top' };
  }

  if (mode === 'addon') {
    const steps = holds.map((h) => h.step_order);
    if (steps.some((s) => typeof s !== 'number' || !Number.isInteger(s) || s < 1)) {
      return { ok: false, error: 'Mode Add-On wajib menyertakan step_order >= 1 di setiap hold' };
    }
    if (new Set(steps).size !== steps.length) {
      return { ok: false, error: 'step_order pada Mode Add-On harus unik' };
    }
  }

  const placeholders = holdIds.map(() => '?').join(', ');
  const foundHolds = db
    .prepare(
      `SELECT wh.id, wh.status, wh.snapshot_id, ws.wall_id, ws.is_active
       FROM wall_holds wh
       JOIN wall_snapshots ws ON ws.id = wh.snapshot_id
       WHERE wh.id IN (${placeholders})`
    )
    .all(...holdIds) as Array<{
    id: number;
    status: string;
    snapshot_id: number;
    wall_id: number;
    is_active: number;
  }>;

  if (foundHolds.length !== holdIds.length || foundHolds.some((h) => h.wall_id !== wallId)) {
    return { ok: false, error: 'Ada hold yang bukan milik snapshot ini atau tidak ditemukan' };
  }
  if (explicitSnapshotId !== undefined) {
    if (foundHolds.some((h) => h.snapshot_id !== explicitSnapshotId)) {
      return { ok: false, error: 'Ada hold yang bukan milik snapshot ini atau tidak ditemukan' };
    }
  } else if (foundHolds.some((h) => h.is_active !== 1)) {
    return { ok: false, error: 'Ada hold dari foto papan yang sudah tidak aktif atau tidak ditemukan' };
  }
  if (foundHolds.some((h) => h.status === 'removed')) {
    return { ok: false, error: 'Tidak bisa memakai hold yang sudah dilepas' };
  }

  const holdById = new Map(foundHolds.map((h) => [h.id, h]));
  const firstStartInput = holds.find((h) => h.role === 'start') ?? holds[0]!;
  const targetSnapshotId = explicitSnapshotId ?? holdById.get(firstStartInput.hold_id)!.snapshot_id;
  return { ok: true, targetSnapshotId };
}

function getFaUser(
  db: DatabaseSync,
  problemId: number,
  setterId: number
): { id: number; nickname: string; created_at: string } | null {
  const row = db
    .prepare(
      `SELECT a.user_id AS id, u.nickname, a.created_at
       FROM attempts a
       JOIN users u ON u.id = a.user_id
       WHERE a.problem_id = ?
         AND a.outcome IN ('send', 'flash')
         AND a.user_id != ?
       ORDER BY a.created_at ASC, a.id ASC
       LIMIT 1`
    )
    .get(problemId, setterId) as { id: number; nickname: string; created_at: string } | undefined;
  return row ?? null;
}

export function getProblemDetail(db: DatabaseSync, problemId: number, currentUserId: number | null) {
  const row = db
    .prepare(
      `SELECT
         p.id, p.wall_id, w.slug AS wall_slug, p.snapshot_id,
         p.setter_id, u.nickname AS setter_nickname,
         p.grade_id, g.label AS grade_label, g.color AS grade_color, g.rank_order AS grade_rank_order,
         p.parent_problem_id, p.name, p.description, p.mode, p.status, p.created_at,
         ws.version AS snapshot_version, ws.image_filename AS snapshot_filename,
         ws.width AS snapshot_width, ws.height AS snapshot_height, ws.is_active AS snapshot_is_active,
         ws.panel_label AS snapshot_panel_label, ws.panel_order AS snapshot_panel_order,
         (SELECT COUNT(*) FROM problem_holds ph
          JOIN wall_holds wh ON wh.id = ph.hold_id
          JOIN wall_snapshots ws_h ON ws_h.id = wh.snapshot_id
          WHERE ph.problem_id = p.id AND ws_h.is_active = 0
         ) AS outdated_snapshot_count,
         (SELECT COUNT(*) FROM problem_holds ph
          JOIN wall_holds wh ON wh.id = ph.hold_id
          WHERE ph.problem_id = p.id AND wh.status = 'removed'
         ) AS missing_hold_count,
         (SELECT COUNT(DISTINCT user_id) FROM attempts WHERE problem_id = p.id AND outcome IN ('send', 'flash')) AS send_count,
         (SELECT COUNT(*) FROM attempts WHERE problem_id = p.id AND outcome = 'try') AS try_count
       FROM problems p
       JOIN walls w ON w.id = p.wall_id
       JOIN users u ON u.id = p.setter_id
       JOIN grades g ON g.id = p.grade_id
       JOIN wall_snapshots ws ON ws.id = p.snapshot_id
       WHERE p.id = ?`
    )
    .get(problemId) as ProblemRow | undefined;

  if (!row) return null;

  const holdRows = db
    .prepare(
      `SELECT
         ph.hold_id, wh.snapshot_id, wh.x, wh.y, wh.radius, wh.rx, wh.ry, wh.status, ph.role, ph.step_order,
         ws.panel_label, ws.panel_order, ws.version AS snapshot_version,
         ws.image_filename, ws.width, ws.height, ws.is_active
       FROM problem_holds ph
       JOIN wall_holds wh ON wh.id = ph.hold_id
       JOIN wall_snapshots ws ON ws.id = wh.snapshot_id
       WHERE ph.problem_id = ?
       ORDER BY
         CASE WHEN ? = 'addon' THEN COALESCE(ph.step_order, 999999) ELSE ph.id END ASC,
         ph.id ASC`
    )
    .all(problemId, row.mode) as Array<{
    hold_id: number;
    snapshot_id: number;
    x: number;
    y: number;
    radius: number;
    rx: number | null;
    ry: number | null;
    status: 'active' | 'removed';
    role: 'start' | 'hand' | 'foot' | 'top';
    step_order: number | null;
    panel_label: string;
    panel_order: number;
    snapshot_version: number;
    image_filename: string;
    width: number;
    height: number;
    is_active: number;
  }>;

  const holds = holdRows.map((h) => ({
    hold_id: h.hold_id,
    snapshot_id: h.snapshot_id,
    panel_label: h.panel_label,
    x: h.x,
    y: h.y,
    radius: h.radius,
    rx: h.rx,
    ry: h.ry,
    status: h.status,
    role: h.role,
    step_order: h.step_order,
  }));

  const snapMap = new Map<
    number,
    {
      id: number;
      wall_id: number;
      version: number;
      image_filename: string;
      image_url: string;
      width: number;
      height: number;
      is_active: boolean;
      panel_label: string;
      panel_order: number;
      hold_count: number;
    }
  >();

  for (const h of holdRows) {
    const existing = snapMap.get(h.snapshot_id);
    if (existing) {
      existing.hold_count += 1;
    } else {
      snapMap.set(h.snapshot_id, {
        id: h.snapshot_id,
        wall_id: row.wall_id,
        version: h.snapshot_version,
        image_filename: h.image_filename,
        image_url: `/uploads/${h.image_filename}`,
        width: h.width,
        height: h.height,
        is_active: Boolean(h.is_active),
        panel_label: h.panel_label,
        panel_order: h.panel_order,
        hold_count: 1,
      });
    }
  }

  const snapshots = Array.from(snapMap.values()).sort(
    (a, b) => a.panel_order - b.panel_order || a.id - b.id
  );
  if (snapshots.length === 0) {
    snapshots.push({
      id: row.snapshot_id,
      wall_id: row.wall_id,
      version: row.snapshot_version,
      image_filename: row.snapshot_filename,
      image_url: `/uploads/${row.snapshot_filename}`,
      width: row.snapshot_width,
      height: row.snapshot_height,
      is_active: Boolean(row.snapshot_is_active),
      panel_label: row.snapshot_panel_label,
      panel_order: row.snapshot_panel_order,
      hold_count: 0,
    });
  }

  const parentProblem = row.parent_problem_id
    ? ((db
        .prepare('SELECT id, name FROM problems WHERE id = ?')
        .get(row.parent_problem_id) as { id: number; name: string } | undefined) ?? null)
    : null;

  const remixes = db
    .prepare('SELECT id, name FROM problems WHERE parent_problem_id = ? ORDER BY created_at ASC, id ASC')
    .all(problemId) as Array<{ id: number; name: string }>;

  const faUser = getFaUser(db, problemId, row.setter_id);

  const inWatchlist =
    currentUserId !== null
      ? Boolean(
          db
            .prepare('SELECT 1 FROM problem_watchlist WHERE user_id = ? AND problem_id = ?')
            .get(currentUserId, problemId)
        )
      : false;

  let myAttempts: { count: number; has_sent: boolean; has_flashed: boolean; outcomes: string[] } | null =
    null;
  if (currentUserId !== null) {
    const mine = db
      .prepare('SELECT outcome FROM attempts WHERE problem_id = ? AND user_id = ? ORDER BY created_at ASC, id ASC')
      .all(problemId, currentUserId) as Array<{ outcome: 'try' | 'send' | 'flash' }>;
    myAttempts = {
      count: mine.length,
      has_sent: mine.some((m) => m.outcome === 'send' || m.outcome === 'flash'),
      has_flashed: mine.some((m) => m.outcome === 'flash'),
      outcomes: mine.map((m) => m.outcome),
    };
  }

  return {
    id: row.id,
    wall_id: row.wall_id,
    wall_slug: row.wall_slug,
    snapshot_id: row.snapshot_id,
    name: row.name,
    description: row.description,
    mode: row.mode,
    status: row.status,
    created_at: row.created_at,
    setter: { id: row.setter_id, nickname: row.setter_nickname },
    grade: {
      id: row.grade_id,
      label: row.grade_label,
      color: row.grade_color,
      rank_order: row.grade_rank_order,
    },
    snapshot: {
      id: row.snapshot_id,
      version: row.snapshot_version,
      image_filename: row.snapshot_filename,
      image_url: `/uploads/${row.snapshot_filename}`,
      width: row.snapshot_width,
      height: row.snapshot_height,
      is_active: Boolean(row.snapshot_is_active),
      panel_label: row.snapshot_panel_label,
      panel_order: row.snapshot_panel_order,
    },
    snapshots,
    parent_problem: parentProblem,
    remixes,
    holds,
    missing_hold_count: row.missing_hold_count,
    is_snapshot_outdated: snapshots.some((s) => !s.is_active) || row.outdated_snapshot_count > 0,
    send_count: row.send_count,
    holds_locked: row.send_count > 0,
    try_count: row.try_count,
    fa_user: faUser,
    my_attempts: myAttempts,
    in_watchlist: inWatchlist,
  };
}

export function createWallProblemRoutes(db: DatabaseSync): Hono<AppEnv> {
  const router = new Hono<AppEnv>();

  router.get('/:slug/problems', optionalAuth(db), (c) => {
    const slug = c.req.param('slug');
    const wall = db.prepare('SELECT id FROM walls WHERE slug = ?').get(slug) as
      | { id: number }
      | undefined;
    if (!wall) {
      return c.json({ error: 'Wall tidak ditemukan' }, 404);
    }

    const gradeIdParam = c.req.query('grade_id');
    const modeParam = c.req.query('mode');
    const unclaimedFaParam = c.req.query('unclaimed_fa');
    const qParam = c.req.query('q')?.trim() ?? '';
    const sortParam = c.req.query('sort') ?? 'newest';
    const statusParam = c.req.query('status') ?? 'active';
    const watchlistParam = c.req.query('watchlist');
    const unsentParam = c.req.query('unsent');
    const currentUser = c.get('user');

    const where: string[] = ['p.wall_id = ?'];
    const params: Array<string | number> = [wall.id];

    if (statusParam === 'active' || statusParam === 'archived') {
      where.push('p.status = ?');
      params.push(statusParam);
    }

    if (gradeIdParam) {
      const gid = Number(gradeIdParam);
      if (Number.isInteger(gid) && gid > 0) {
        where.push('p.grade_id = ?');
        params.push(gid);
      }
    }

    if (modeParam === 'normal' || modeParam === 'addon') {
      where.push('p.mode = ?');
      params.push(modeParam);
    }

    if (qParam) {
      where.push('(lower(p.name) LIKE lower(?) OR lower(p.description) LIKE lower(?) OR lower(u.nickname) LIKE lower(?))');
      const pat = `%${qParam}%`;
      params.push(pat, pat, pat);
    }

    let orderBy = 'p.created_at DESC, p.id DESC';
    if (sortParam === 'sends') {
      orderBy = 'send_count DESC, p.id DESC';
    } else if (sortParam === 'grade_asc') {
      orderBy = 'g.rank_order ASC, p.id DESC';
    } else if (sortParam === 'grade_desc') {
      orderBy = 'g.rank_order DESC, p.id DESC';
    }

    const queryParams: Array<string | number> = [wall.id, ...params];
    const rows = db
      .prepare(
        `WITH fa_first AS (
           SELECT
             a.problem_id,
             a.user_id,
             u_fa.nickname,
             a.created_at,
             ROW_NUMBER() OVER (PARTITION BY a.problem_id ORDER BY a.created_at ASC, a.id ASC) AS rn
           FROM attempts a
           JOIN problems p2 ON p2.id = a.problem_id
           JOIN users u_fa ON u_fa.id = a.user_id
           WHERE p2.wall_id = ?
             AND a.outcome IN ('send', 'flash')
             AND a.user_id != p2.setter_id
         )
         SELECT
           p.id, p.wall_id, w.slug AS wall_slug, p.snapshot_id,
           p.setter_id, u.nickname AS setter_nickname,
           p.grade_id, g.label AS grade_label, g.color AS grade_color, g.rank_order AS grade_rank_order,
           p.parent_problem_id, p.name, p.description, p.mode, p.status, p.created_at,
           ws.version AS snapshot_version, ws.image_filename AS snapshot_filename,
           ws.width AS snapshot_width, ws.height AS snapshot_height, ws.is_active AS snapshot_is_active,
           ws.panel_label AS snapshot_panel_label, ws.panel_order AS snapshot_panel_order,
           (SELECT COUNT(*) FROM problem_holds ph
            JOIN wall_holds wh ON wh.id = ph.hold_id
            JOIN wall_snapshots ws_h ON ws_h.id = wh.snapshot_id
            WHERE ph.problem_id = p.id AND ws_h.is_active = 0
           ) AS outdated_snapshot_count,
           (SELECT COUNT(*) FROM problem_holds ph
            JOIN wall_holds wh ON wh.id = ph.hold_id
            WHERE ph.problem_id = p.id AND wh.status = 'removed'
           ) AS missing_hold_count,
           (SELECT COUNT(DISTINCT user_id) FROM attempts WHERE problem_id = p.id AND outcome IN ('send', 'flash')) AS send_count,
           (SELECT COUNT(*) FROM attempts WHERE problem_id = p.id AND outcome = 'try') AS try_count,
           fa.user_id AS fa_user_id,
           fa.nickname AS fa_nickname,
           fa.created_at AS fa_created_at
         FROM problems p
         JOIN walls w ON w.id = p.wall_id
         JOIN users u ON u.id = p.setter_id
         JOIN grades g ON g.id = p.grade_id
         JOIN wall_snapshots ws ON ws.id = p.snapshot_id
         LEFT JOIN fa_first fa ON fa.problem_id = p.id AND fa.rn = 1
         WHERE ${where.join(' AND ')}
         ORDER BY ${orderBy}`
      )
      .all(...queryParams) as unknown as ProblemRow[];

    let problems = rows.map((row) => {
      const faUser =
        row.fa_user_id != null && row.fa_nickname != null && row.fa_created_at != null
          ? { id: row.fa_user_id, nickname: row.fa_nickname, created_at: row.fa_created_at }
          : null;
      return {
        id: row.id,
        wall_id: row.wall_id,
        wall_slug: row.wall_slug,
        snapshot_id: row.snapshot_id,
        parent_problem_id: row.parent_problem_id,
        name: row.name,
        description: row.description,
        mode: row.mode,
        status: row.status,
        created_at: row.created_at,
        setter: { id: row.setter_id, nickname: row.setter_nickname },
        grade: {
          id: row.grade_id,
          label: row.grade_label,
          color: row.grade_color,
          rank_order: row.grade_rank_order,
        },
        missing_hold_count: row.missing_hold_count,
        is_snapshot_outdated: row.outdated_snapshot_count > 0 || row.snapshot_is_active === 0,
        send_count: row.send_count,
        try_count: row.try_count,
        fa_user: faUser,
        in_watchlist: false,
        my_status: null as 'flashed' | 'sent' | 'tried' | null,
      };
    });

    if (unclaimedFaParam === '1' || unclaimedFaParam === 'true') {
      problems = problems.filter((p) => p.fa_user === null);
    }

    const watchlistIds = new Set<number>();
    const myStatusMap = new Map<number, 'flashed' | 'sent' | 'tried'>();
    if (currentUser && problems.length > 0) {
      const wlRows = db
        .prepare('SELECT problem_id FROM problem_watchlist WHERE user_id = ?')
        .all(currentUser.id) as Array<{ problem_id: number }>;
      for (const r of wlRows) watchlistIds.add(r.problem_id);

      const attRows = db
        .prepare(
          `SELECT problem_id,
                  MAX(CASE WHEN outcome = 'flash' THEN 1 ELSE 0 END) AS has_flash,
                  MAX(CASE WHEN outcome = 'send' THEN 1 ELSE 0 END) AS has_send
           FROM attempts
           WHERE user_id = ?
           GROUP BY problem_id`
        )
        .all(currentUser.id) as Array<{
        problem_id: number;
        has_flash: number;
        has_send: number;
      }>;
      for (const r of attRows) {
        if (r.has_flash) myStatusMap.set(r.problem_id, 'flashed');
        else if (r.has_send) myStatusMap.set(r.problem_id, 'sent');
        else myStatusMap.set(r.problem_id, 'tried');
      }
    }

    const shouldFilterWatchlist = watchlistParam === '1' || watchlistParam === 'true';
    const shouldFilterUnsent = unsentParam === '1' || unsentParam === 'true';

    problems = problems
      .map((p) => ({
        ...p,
        in_watchlist: watchlistIds.has(p.id),
        my_status: myStatusMap.get(p.id) ?? null,
      }))
      .filter((p) => (shouldFilterWatchlist ? p.in_watchlist : true))
      .filter((p) => (shouldFilterUnsent ? p.my_status !== 'sent' && p.my_status !== 'flashed' : true));

    const keptIds = new Set(problems.map((p) => p.id));

    const previewMap = new Map<
      number,
      {
        image_url: string;
        width: number;
        height: number;
        panel_label: string;
        panel_count: number;
        holds: Array<{
          x: number;
          y: number;
          radius: number;
          rx: number | null;
          ry: number | null;
          role: 'start' | 'hand' | 'foot' | 'top';
        }>;
      }
    >();

    if (problems.length > 0) {
      const problemIds = problems.map((p) => p.id);
      const placeholders = problemIds.map(() => '?').join(', ');
      const holdPreviewRows = db
        .prepare(
          `SELECT
             ph.problem_id,
             ph.role,
             wh.snapshot_id,
             wh.x,
             wh.y,
             wh.radius,
             wh.rx,
             wh.ry,
             ws.image_filename,
             ws.width,
             ws.height,
             ws.panel_label,
             ws.panel_order
           FROM problem_holds ph
           JOIN wall_holds wh ON wh.id = ph.hold_id
           JOIN wall_snapshots ws ON ws.id = wh.snapshot_id
           WHERE ph.problem_id IN (${placeholders})
           ORDER BY ws.panel_order ASC, ws.id ASC, COALESCE(ph.step_order, 999999) ASC, ph.id ASC`
        )
        .all(...problemIds) as Array<{
        problem_id: number;
        role: 'start' | 'hand' | 'foot' | 'top';
        snapshot_id: number;
        x: number;
        y: number;
        radius: number;
        rx: number | null;
        ry: number | null;
        image_filename: string;
        width: number;
        height: number;
        panel_label: string;
        panel_order: number;
      }>;

      const byProblem = new Map<number, typeof holdPreviewRows>();
      for (const hr of holdPreviewRows) {
        const list = byProblem.get(hr.problem_id);
        if (list) {
          list.push(hr);
        } else {
          byProblem.set(hr.problem_id, [hr]);
        }
      }

      for (const row of rows) {
        if (!keptIds.has(row.id)) continue;
        const hrs = byProblem.get(row.id) ?? [];
        if (hrs.length === 0) {
          previewMap.set(row.id, {
            image_url: `/uploads/${row.snapshot_filename}`,
            width: row.snapshot_width,
            height: row.snapshot_height,
            panel_label: row.snapshot_panel_label,
            panel_count: 1,
            holds: [],
          });
          continue;
        }

        const panelCounts = new Map<
          number,
          { count: number; order: number; meta: (typeof hrs)[number] }
        >();
        for (const h of hrs) {
          const entry = panelCounts.get(h.snapshot_id);
          if (entry) {
            entry.count += 1;
          } else {
            panelCounts.set(h.snapshot_id, {
              count: 1,
              order: h.panel_order,
              meta: h,
            });
          }
        }

        let primary = Array.from(panelCounts.values())[0]!;
        for (const candidate of panelCounts.values()) {
          if (
            candidate.count > primary.count ||
            (candidate.count === primary.count && candidate.meta.snapshot_id === row.snapshot_id)
          ) {
            primary = candidate;
          }
        }

        const primaryHolds = hrs
          .filter((h) => h.snapshot_id === primary.meta.snapshot_id)
          .map((h) => ({
            x: h.x,
            y: h.y,
            radius: h.radius,
            rx: h.rx,
            ry: h.ry,
            role: h.role,
          }));

        previewMap.set(row.id, {
          image_url: `/uploads/${primary.meta.image_filename}`,
          width: primary.meta.width,
          height: primary.meta.height,
          panel_label: primary.meta.panel_label,
          panel_count: panelCounts.size,
          holds: primaryHolds,
        });
      }
    }

    const enrichedProblems = problems.map((p) => ({
      ...p,
      preview: previewMap.get(p.id),
    }));

    return c.json({ problems: enrichedProblems }, 200);
  });

  router.post('/:slug/problems', requireAuth(db), async (c) => {
    const slug = c.req.param('slug');
    const wall = db.prepare('SELECT id FROM walls WHERE slug = ?').get(slug) as
      | { id: number }
      | undefined;
    if (!wall) {
      return c.json({ error: 'Wall tidak ditemukan' }, 404);
    }

    let body: unknown;
    try {
      body = await c.req.json();
    } catch {
      return c.json({ error: 'Body JSON tidak valid' }, 400);
    }

    const parsed = createProblemSchema.safeParse(body);
    if (!parsed.success) {
      return c.json({ error: parsed.error.issues[0]?.message ?? 'Data jalur tidak valid' }, 400);
    }

    const data = parsed.data;
    const user = c.get('user')!;

    if (data.snapshot_id !== undefined) {
      const snap = db
        .prepare('SELECT id FROM wall_snapshots WHERE id = ? AND wall_id = ?')
        .get(data.snapshot_id, wall.id);
      if (!snap) {
        return c.json({ error: 'Snapshot tidak valid untuk wall ini' }, 400);
      }
    } else {
      const activeSnap = db
        .prepare('SELECT id FROM wall_snapshots WHERE wall_id = ? AND is_active = 1 LIMIT 1')
        .get(wall.id) as { id: number } | undefined;
      if (!activeSnap) {
        return c.json({ error: 'Wall belum memiliki foto snapshot aktif' }, 400);
      }
    }

    let targetGradeId = data.grade_id;
    if (!targetGradeId) {
      const defGrade = db
        .prepare('SELECT id FROM grades WHERE wall_id = ? AND is_default = 1 ORDER BY id ASC LIMIT 1')
        .get(wall.id) as { id: number } | undefined;
      if (!defGrade) {
        return c.json({ error: 'Grade default tidak ditemukan' }, 400);
      }
      targetGradeId = defGrade.id;
    } else {
      const g = db
        .prepare('SELECT id FROM grades WHERE id = ? AND wall_id = ?')
        .get(targetGradeId, wall.id);
      if (!g) {
        return c.json({ error: 'Grade tidak valid untuk wall ini' }, 400);
      }
    }

    if (data.parent_problem_id) {
      const parent = db
        .prepare('SELECT id FROM problems WHERE id = ? AND wall_id = ?')
        .get(data.parent_problem_id, wall.id);
      if (!parent) {
        return c.json({ error: 'Jalur induk Remix tidak ditemukan' }, 400);
      }
    }

    const holdCheck = validateProblemHolds(db, wall.id, data.mode, data.holds, data.snapshot_id);
    if (!holdCheck.ok) {
      return c.json({ error: holdCheck.error }, 400);
    }
    const targetSnapshotId = holdCheck.targetSnapshotId;

    let newProblemId: number;
    try {
      db.exec('BEGIN IMMEDIATE');
      const insertProb = db
        .prepare(
          `INSERT INTO problems
             (wall_id, snapshot_id, setter_id, grade_id, parent_problem_id, name, description, mode, status)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'active')`
        )
        .run(
          wall.id,
          targetSnapshotId,
          user.id,
          targetGradeId,
          data.parent_problem_id ?? null,
          data.name,
          data.description,
          data.mode
        );
      newProblemId = Number(insertProb.lastInsertRowid);

      const insertPH = db.prepare(
        'INSERT INTO problem_holds (problem_id, hold_id, role, step_order) VALUES (?, ?, ?, ?)'
      );
      for (const h of data.holds) {
        insertPH.run(
          newProblemId,
          h.hold_id,
          h.role,
          data.mode === 'addon' ? (h.step_order ?? null) : null
        );
      }
      db.exec('COMMIT');
    } catch (err) {
      try {
        db.exec('ROLLBACK');
      } catch {
        // ignore
      }
      throw err;
    }

    const problem = getProblemDetail(db, newProblemId, user.id);
    return c.json({ problem }, 201);
  });

  return router;
}

export function createProblemRoutes(db: DatabaseSync): Hono<AppEnv> {
  const router = new Hono<AppEnv>();

  router.get('/:id', optionalAuth(db), (c) => {
    const id = Number(c.req.param('id'));
    if (!Number.isInteger(id) || id <= 0) {
      return c.json({ error: 'ID jalur tidak valid' }, 400);
    }
    const user = c.get('user');
    const problem = getProblemDetail(db, id, user?.id ?? null);
    if (!problem) {
      return c.json({ error: 'Jalur tidak ditemukan' }, 404);
    }
    return c.json({ problem }, 200);
  });

  router.post('/:id/watchlist', requireAuth(db), (c) => {
    const id = Number(c.req.param('id'));
    if (!Number.isInteger(id) || id <= 0) {
      return c.json({ error: 'ID jalur tidak valid' }, 400);
    }
    const exists = db.prepare('SELECT id FROM problems WHERE id = ?').get(id);
    if (!exists) {
      return c.json({ error: 'Jalur tidak ditemukan' }, 404);
    }
    const user = c.get('user')!;
    db.prepare('INSERT OR IGNORE INTO problem_watchlist (user_id, problem_id) VALUES (?, ?)').run(
      user.id,
      id
    );
    return c.json({ in_watchlist: true }, 200);
  });

  router.delete('/:id/watchlist', requireAuth(db), (c) => {
    const id = Number(c.req.param('id'));
    if (!Number.isInteger(id) || id <= 0) {
      return c.json({ error: 'ID jalur tidak valid' }, 400);
    }
    const exists = db.prepare('SELECT id FROM problems WHERE id = ?').get(id);
    if (!exists) {
      return c.json({ error: 'Jalur tidak ditemukan' }, 404);
    }
    const user = c.get('user')!;
    db.prepare('DELETE FROM problem_watchlist WHERE user_id = ? AND problem_id = ?').run(user.id, id);
    return c.json({ in_watchlist: false }, 200);
  });

  router.patch('/:id', requireAuth(db), async (c) => {
    const id = Number(c.req.param('id'));
    if (!Number.isInteger(id) || id <= 0) {
      return c.json({ error: 'ID jalur tidak valid' }, 400);
    }

    let body: unknown;
    try {
      body = await c.req.json();
    } catch {
      return c.json({ error: 'Body JSON tidak valid' }, 400);
    }

    const existing = db
      .prepare(
        'SELECT id, wall_id, snapshot_id, setter_id, grade_id, name, description, mode, status FROM problems WHERE id = ?'
      )
      .get(id) as
      | {
          id: number;
          wall_id: number;
          snapshot_id: number;
          setter_id: number;
          grade_id: number;
          name: string;
          description: string;
          mode: 'normal' | 'addon';
          status: 'active' | 'archived';
        }
      | undefined;

    if (!existing) {
      return c.json({ error: 'Jalur tidak ditemukan' }, 404);
    }

    const user = c.get('user')!;
    if (existing.setter_id !== user.id && user.role !== 'admin') {
      return c.json({ error: 'Hanya pembuat jalur atau admin yang bisa mengubah jalur ini' }, 403);
    }

    const parsed = patchProblemSchema.safeParse(body);
    if (!parsed.success) {
      return c.json({ error: parsed.error.issues[0]?.message ?? 'Data update jalur tidak valid' }, 400);
    }

    if (parsed.data.grade_id !== undefined) {
      const g = db
        .prepare('SELECT id FROM grades WHERE id = ? AND wall_id = ?')
        .get(parsed.data.grade_id, existing.wall_id);
      if (!g) {
        return c.json({ error: 'Grade tidak valid untuk wall ini' }, 400);
      }
    }

    const nextMode = parsed.data.mode ?? existing.mode;
    const isChangingStructure =
      parsed.data.holds !== undefined || (parsed.data.mode !== undefined && parsed.data.mode !== existing.mode);

    if (!isChangingStructure) {
      db.prepare(
        'UPDATE problems SET name = ?, description = ?, grade_id = ?, status = ? WHERE id = ?'
      ).run(
        parsed.data.name ?? existing.name,
        parsed.data.description ?? existing.description,
        parsed.data.grade_id ?? existing.grade_id,
        parsed.data.status ?? existing.status,
        id
      );

      const problem = getProblemDetail(db, id, user.id);
      return c.json({ problem }, 200);
    }

    const lockCheck = db
      .prepare("SELECT 1 AS hit FROM attempts WHERE problem_id = ? AND outcome IN ('send', 'flash') LIMIT 1")
      .get(id);
    if (lockCheck) {
      return c.json(
        {
          error:
            'Hold dan mode jalur terkunci karena sudah pernah di-send/flash. Gunakan Remix untuk membuat versi baru.',
        },
        409
      );
    }

    if (nextMode === 'addon' && parsed.data.holds === undefined) {
      return c.json(
        { error: 'Mengubah mode ke Add-On wajib menyertakan daftar hold dengan step_order' },
        400
      );
    }

    let targetSnapshotId = existing.snapshot_id;
    if (parsed.data.holds !== undefined) {
      const holdCheck = validateProblemHolds(db, existing.wall_id, nextMode, parsed.data.holds);
      if (!holdCheck.ok) {
        return c.json({ error: holdCheck.error }, 400);
      }
      targetSnapshotId = holdCheck.targetSnapshotId;
    }

    let lockedInTx = false;
    try {
      db.exec('BEGIN IMMEDIATE');
      const txLock = db
        .prepare("SELECT 1 AS hit FROM attempts WHERE problem_id = ? AND outcome IN ('send', 'flash') LIMIT 1")
        .get(id);
      if (txLock) {
        db.exec('ROLLBACK');
        lockedInTx = true;
      } else {
        if (parsed.data.holds !== undefined) {
          const newHoldIds = parsed.data.holds.map((h) => h.hold_id);
          const placeholders = newHoldIds.map(() => '?').join(', ');
          db.prepare(
            `UPDATE attempts
             SET fell_hold_id = NULL
             WHERE problem_id = ?
               AND fell_hold_id IS NOT NULL
               AND fell_hold_id NOT IN (${placeholders})`
          ).run(id, ...newHoldIds);

          db.prepare('DELETE FROM problem_holds WHERE problem_id = ?').run(id);
          const insertPH = db.prepare(
            'INSERT INTO problem_holds (problem_id, hold_id, role, step_order) VALUES (?, ?, ?, ?)'
          );
          for (const h of parsed.data.holds) {
            insertPH.run(
              id,
              h.hold_id,
              h.role,
              nextMode === 'addon' ? (h.step_order ?? null) : null
            );
          }
        } else if (nextMode === 'normal') {
          db.prepare('UPDATE problem_holds SET step_order = NULL WHERE problem_id = ?').run(id);
        }

        const txExisting = db
          .prepare(
            'SELECT name, description, grade_id, status, snapshot_id FROM problems WHERE id = ?'
          )
          .get(id) as
          | {
              name: string;
              description: string;
              grade_id: number;
              status: 'active' | 'archived';
              snapshot_id: number;
            }
          | undefined;
        const base = txExisting ?? existing;
        const finalSnapshotId = parsed.data.holds !== undefined ? targetSnapshotId : base.snapshot_id;

        db.prepare(
          'UPDATE problems SET name = ?, description = ?, grade_id = ?, status = ?, mode = ?, snapshot_id = ? WHERE id = ?'
        ).run(
          parsed.data.name ?? base.name,
          parsed.data.description ?? base.description,
          parsed.data.grade_id ?? base.grade_id,
          parsed.data.status ?? base.status,
          nextMode,
          finalSnapshotId,
          id
        );

        db.exec('COMMIT');
      }
    } catch (err) {
      try {
        db.exec('ROLLBACK');
      } catch {
        // ignore
      }
      throw err;
    }

    if (lockedInTx) {
      return c.json(
        {
          error:
            'Hold dan mode jalur terkunci karena sudah pernah di-send/flash. Gunakan Remix untuk membuat versi baru.',
        },
        409
      );
    }

    const problem = getProblemDetail(db, id, user.id);
    return c.json({ problem }, 200);
  });

  return router;
}
