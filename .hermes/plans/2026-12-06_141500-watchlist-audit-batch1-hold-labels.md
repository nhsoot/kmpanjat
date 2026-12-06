# Boulder XWASI: Watchlist, Label Hold ID, Status Send & Audit Batch 1 Implementation Plan

> **For Hermes (Executor):** Execute this plan **one task at a time** starting at Task 0, with one git commit per task. **Rule:** if a task fails 2x, STOP and report — do not improvise outside the plan. Recommended execution model: `/model river` (fast/cheap); review on `/model berat` (or `opus5`).

**Goal:** Menambahkan fitur Watchlist jalur (persisten di SQLite per akun), status pribadi (`Flashed`/`Sent`/`Tried`) + filter `Belum Send` di daftar jalur, mengganti label role hold UI ke `Start / Tangan / Kaki / Top`, serta membereskan seluruh temuan UX & aksesibilitas Audit Batch 1.

**Architecture:** Watchlist disimpan di tabel SQLite baru `problem_watchlist` (`user_id`, `problem_id`) yang di-JOIN langsung pada `GET /api/walls/:slug/problems` dan `GET /api/problems/:id` (menggunakan `optionalAuth` yang sudah ada) bersama agregasi `my_status` dari tabel `attempts`. Frontend memusatkan label hold di `web/src/lib/holdRoles.ts`, menyinkronkan filter `WallBrowsePage` ke URL via `useSearchParams` + debounce 250 ms, dan memperbaiki interaksi desktop/mobile (`Ctrl+Wheel` zoom, `Escape` di `AuthModal`, konfirmasi Arsip/Logout, `:focus-visible`, dan ukuran touch target mobile).

**Tech Stack:** Node.js 22 (`node:sqlite`), Hono 4, Zod, Vitest 3, React 19, React Router 7, TypeScript 5.8, Vite 6.

---

## Grounding & Baseline (Verified Before Planning)

- **Repo:** `/data/home/kmpanjat` (branch `main`, baseline commit `b2a06ca`, working tree clean).
- **Git config:** `user.name = Nafis`, `user.email = alinafis1337@gmail.com`.
- **Test harness:** `npm test` (`vitest run`) — baseline **11 test files, 64 tests passed**.
- **Build:** `npm run build` (`tsc -p tsconfig.json && npm --prefix web run build`) — baseline green.
- **Probed issues on live app (`http://127.0.0.1:3456`):**
  - `AuthModal`: menekan `Escape` tidak menutup modal (`stillOpenAfterEsc: true`).
  - `styles.css`: 0 aturan `:focus-visible` untuk tombol/link/chip.
  - `WallBrowsePage`: filter hilang saat navigasi balik, search tanpa debounce, empty state selalu menampilkan `Buat Jalur Pertama`.
  - Mobile (`360×740`) touch targets: `.view-toggle-btn` `34×30px`, `.btn-sm` tinggi `34px`, `.wall-zoom-icon-btn` `36×36px`.
  - `WallCanvas.tsx`: `onWheel` passive memicu zoom in saat scroll halaman ke atas di desktop.
  - `App.tsx`: header subtext menampilkan `Snapshot v2 • 247 hold` saat 2 panel aktif; `.user-pill` langsung logout 1 klik tanpa konfirmasi.

---

### Task 0: Commit Baseline Plan File

**Objective:** Pastikan baseline test lulus dan commit file plan ini ke repo sebagai acuan review.

**Files:**
- Track: `.hermes/plans/2026-12-06_141500-watchlist-audit-batch1-hold-labels.md`

**Step 1: Verifikasi baseline test**

Run:
```bash
cd /data/home/kmpanjat && npm test
```
Expected: `Test Files 11 passed (11)`, `Tests 64 passed (64)`.

**Step 2: Commit plan**

Tulis pesan commit ke `$TMPDIR/kmpanjat-commit-msg.txt` (`docs(plan): add watchlist, hold labels, and audit batch 1 plan`), lalu jalankan di turn berikutnya:
```bash
cd /data/home/kmpanjat && git add .hermes/plans/2026-12-06_141500-watchlist-audit-batch1-hold-labels.md && git commit -F "$TMPDIR/kmpanjat-commit-msg.txt" && git status --short
```
Expected: working tree clean.

---

### Task 1: DB Schema & Backend API untuk Watchlist + `my_status`

**Objective:** Tambah tabel `problem_watchlist`, endpoint `POST/DELETE /api/problems/:id/watchlist`, serta field `in_watchlist` & `my_status` dan filter query `watchlist` & `unsent` di API problems.

**Files:**
- Modify: `src/db/schema.ts`
- Modify: `src/routes/problems.ts`
- Create: `tests/watchlist.test.ts`

**Step 1: Write failing test (`tests/watchlist.test.ts`)**

Buat `tests/watchlist.test.ts`:

```ts
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { Hono } from 'hono';
import sharp from 'sharp';
import type { DatabaseSync } from 'node:sqlite';
import { openDatabase } from '../src/db/connection.js';
import { seedDefaults } from '../src/db/seed.js';
import { createAuthRoutes } from '../src/routes/auth.js';
import { createWallRoutes } from '../src/routes/walls.js';
import { createSnapshotHoldsRoutes } from '../src/routes/holds.js';
import { createWallProblemRoutes, createProblemRoutes } from '../src/routes/problems.js';
import { createProblemAttemptsRoutes } from '../src/routes/attempts.js';

describe('problem watchlist and personal my_status filters', () => {
  let db: DatabaseSync;
  let uploadDir: string;
  let app: Hono;
  let climberAToken: string;
  let climberBToken: string;
  let prob1Id: number;
  let prob2Id: number;
  let prob3Id: number;

  beforeEach(async () => {
    uploadDir = fs.mkdtempSync(path.join(os.tmpdir(), 'kmp-wl-'));
    db = openDatabase(':memory:');
    seedDefaults(db, { adminNickname: 'admin', adminPin: '1234' });

    app = new Hono();
    app.route('/api/auth', createAuthRoutes(db));
    app.route('/api/walls', createWallRoutes(db, uploadDir));
    app.route('/api/walls', createWallProblemRoutes(db));
    app.route('/api/snapshots', createSnapshotHoldsRoutes(db));
    app.route('/api/problems', createProblemRoutes(db));
    app.route('/api/problems', createProblemAttemptsRoutes(db));

    const adminLogin = await app.request('/api/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ nickname: 'admin', pin: '1234' }),
    });
    const adminToken = ((await adminLogin.json()) as { token: string }).token;

    const regA = await app.request('/api/auth/register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ nickname: 'ClimberA', pin: '1111' }),
    });
    climberAToken = ((await regA.json()) as { token: string }).token;

    const regB = await app.request('/api/auth/register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ nickname: 'ClimberB', pin: '2222' }),
    });
    climberBToken = ((await regB.json()) as { token: string }).token;

    const png = await sharp({
      create: { width: 100, height: 100, channels: 3, background: { r: 20, g: 30, b: 40 } },
    })
      .png()
      .toBuffer();
    const form = new FormData();
    form.append('image', new Blob([new Uint8Array(png)], { type: 'image/png' }), 'wall.png');
    const snapRes = await app.request('/api/walls/xwasi/snapshots', {
      method: 'POST',
      headers: { Authorization: `Bearer ${adminToken}` },
      body: form,
    });
    const snapId = ((await snapRes.json()) as { snapshot: { id: number } }).snapshot.id;

    const holdsRes = await app.request(`/api/snapshots/${snapId}/holds`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({
        holds: [
          { x: 0.2, y: 0.8, radius: 0.03 },
          { x: 0.8, y: 0.2, radius: 0.03 },
        ],
      }),
    });
    const holdIds = ((await holdsRes.json()) as { holds: Array<{ id: number }> }).holds.map((h) => h.id);

    async function makeProb(name: string): Promise<number> {
      const res = await app.request('/api/walls/xwasi/problems', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
        body: JSON.stringify({
          name,
          holds: [
            { hold_id: holdIds[0], role: 'start' },
            { hold_id: holdIds[1], role: 'top' },
          ],
        }),
      });
      return ((await res.json()) as { problem: { id: number } }).problem.id;
    }

    prob1Id = await makeProb('Jalur Satu');
    prob2Id = await makeProb('Jalur Dua');
    prob3Id = await makeProb('Jalur Tiga');
  });

  afterEach(() => {
    db.close();
    fs.rmSync(uploadDir, { recursive: true, force: true });
  });

  it('requires auth for watchlist mutations and returns safe defaults for guests', async () => {
    const postAnon = await app.request(`/api/problems/${prob1Id}/watchlist`, { method: 'POST' });
    expect(postAnon.status).toBe(401);

    const delAnon = await app.request(`/api/problems/${prob1Id}/watchlist`, { method: 'DELETE' });
    expect(delAnon.status).toBe(401);

    const listAnon = await app.request('/api/walls/xwasi/problems');
    expect(listAnon.status).toBe(200);
    const listData = (await listAnon.json()) as {
      problems: Array<{ id: number; in_watchlist: boolean; my_status: string | null }>;
    };
    expect(listData.problems).toHaveLength(3);
    expect(listData.problems.every((p) => p.in_watchlist === false && p.my_status === null)).toBe(true);

    const wlAnon = await app.request('/api/walls/xwasi/problems?watchlist=1');
    expect(wlAnon.status).toBe(200);
    expect(((await wlAnon.json()) as { problems: unknown[] }).problems).toEqual([]);
  });

  it('adds, deduplicates, isolates per user, and removes watchlist entries', async () => {
    const add1 = await app.request(`/api/problems/${prob1Id}/watchlist`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${climberAToken}` },
    });
    expect(add1.status).toBe(200);
    expect(await add1.json()).toEqual({ in_watchlist: true });

    // Idempotent duplicate add
    const addDup = await app.request(`/api/problems/${prob1Id}/watchlist`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${climberAToken}` },
    });
    expect(addDup.status).toBe(200);

    // Detail reflects in_watchlist for A, false for B
    const detailA = await app.request(`/api/problems/${prob1Id}`, {
      headers: { Authorization: `Bearer ${climberAToken}` },
    });
    expect(((await detailA.json()) as { problem: { in_watchlist: boolean } }).problem.in_watchlist).toBe(true);

    const detailB = await app.request(`/api/problems/${prob1Id}`, {
      headers: { Authorization: `Bearer ${climberBToken}` },
    });
    expect(((await detailB.json()) as { problem: { in_watchlist: boolean } }).problem.in_watchlist).toBe(false);

    // Filter watchlist=1 returns only prob1 for A and empty for B
    const listA = await app.request('/api/walls/xwasi/problems?watchlist=1', {
      headers: { Authorization: `Bearer ${climberAToken}` },
    });
    const idsA = ((await listA.json()) as { problems: Array<{ id: number }> }).problems.map((p) => p.id);
    expect(idsA).toEqual([prob1Id]);

    const listB = await app.request('/api/walls/xwasi/problems?watchlist=1', {
      headers: { Authorization: `Bearer ${climberBToken}` },
    });
    expect(((await listB.json()) as { problems: unknown[] }).problems).toEqual([]);

    // Remove from watchlist
    const delA = await app.request(`/api/problems/${prob1Id}/watchlist`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${climberAToken}` },
    });
    expect(delA.status).toBe(200);
    expect(await delA.json()).toEqual({ in_watchlist: false });

    const listAfter = await app.request('/api/walls/xwasi/problems?watchlist=1', {
      headers: { Authorization: `Bearer ${climberAToken}` },
    });
    expect(((await listAfter.json()) as { problems: unknown[] }).problems).toEqual([]);
  });

  it('returns 404 when toggling watchlist on unknown problem id', async () => {
    const res = await app.request('/api/problems/99999/watchlist', {
      method: 'POST',
      headers: { Authorization: `Bearer ${climberAToken}` },
    });
    expect(res.status).toBe(404);
  });

  it('computes my_status (flashed/sent/tried/null) and filters unsent=1 accurately', async () => {
    // prob1: flash, prob2: try then send, prob3: try only
    await app.request(`/api/problems/${prob1Id}/attempts`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${climberAToken}` },
      body: JSON.stringify({ outcome: 'flash' }),
    });
    await app.request(`/api/problems/${prob2Id}/attempts`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${climberAToken}` },
      body: JSON.stringify({ outcome: 'try' }),
    });
    await app.request(`/api/problems/${prob2Id}/attempts`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${climberAToken}` },
      body: JSON.stringify({ outcome: 'send' }),
    });
    await app.request(`/api/problems/${prob3Id}/attempts`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${climberAToken}` },
      body: JSON.stringify({ outcome: 'try' }),
    });

    const listRes = await app.request('/api/walls/xwasi/problems', {
      headers: { Authorization: `Bearer ${climberAToken}` },
    });
    const byId = new Map(
      ((await listRes.json()) as { problems: Array<{ id: number; my_status: string | null }> }).problems.map(
        (p) => [p.id, p.my_status]
      )
    );
    expect(byId.get(prob1Id)).toBe('flashed');
    expect(byId.get(prob2Id)).toBe('sent');
    expect(byId.get(prob3Id)).toBe('tried');

    // unsent=1 keeps prob3 (tried), excludes prob1 (flashed) and prob2 (sent)
    const unsentRes = await app.request('/api/walls/xwasi/problems?unsent=1', {
      headers: { Authorization: `Bearer ${climberAToken}` },
    });
    const unsentIds = ((await unsentRes.json()) as { problems: Array<{ id: number }> }).problems.map(
      (p) => p.id
    );
    expect(unsentIds).toEqual([prob3Id]);
  });
});
```

**Step 2: Run test to verify RED**

Run:
```bash
cd /data/home/kmpanjat && npx vitest run tests/watchlist.test.ts
```
Expected: FAIL (404 on `/api/problems/:id/watchlist`, `in_watchlist` & `my_status` undefined).

**Step 3: Implement schema & routes**

1. Di `src/db/schema.ts`, tambahkan sebelum `CREATE INDEX`:
```sql
CREATE TABLE IF NOT EXISTS problem_watchlist (
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  problem_id INTEGER NOT NULL REFERENCES problems(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  PRIMARY KEY (user_id, problem_id)
);
```
Dan tambahkan index di bagian index:
```sql
CREATE INDEX IF NOT EXISTS idx_watchlist_user ON problem_watchlist(user_id, created_at DESC);
```

2. Di `src/routes/problems.ts`:
- Di `getProblemDetail(db, problemId, currentUserId)`:
  - Cek `inWatchlist`:
    ```ts
    const inWatchlist =
      currentUserId !== null
        ? Boolean(
            db
              .prepare('SELECT 1 FROM problem_watchlist WHERE user_id = ? AND problem_id = ?')
              .get(currentUserId, problemId)
          )
        : false;
    ```
  - Tambahkan `in_watchlist: inWatchlist` pada objek return.
- Di `GET /:slug/problems`:
  - Ambil `const currentUser = c.get('user');`
  - Baca query params tambahan:
    ```ts
    const watchlistParam = c.req.query('watchlist');
    const unsentParam = c.req.query('unsent');
    ```
  - Setelah `problems` dipetakan dan `unclaimed_fa` difilter:
    - Ambil set `watchlistIds` & map `myStatusMap` (`Map<number, 'flashed' | 'sent' | 'tried'>`) jika `currentUser` ada dan `problems.length > 0`:
      ```ts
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
      ```
    - Pasang `in_watchlist: watchlistIds.has(p.id)` dan `my_status: myStatusMap.get(p.id) ?? null` pada setiap item `problems`.
    - Terapkan filter `watchlistParam === '1' || watchlistParam === 'true'` (`problems = problems.filter((p) => p.in_watchlist)`) dan `unsentParam === '1' || unsentParam === 'true'` (`problems = problems.filter((p) => p.my_status !== 'sent' && p.my_status !== 'flashed')`).
    - Pastikan filter ini dilakukan **sebelum** query `previewMap` agar tidak memproses preview jalur yang tersaring.
- Di `createProblemRoutes(db)`:
  - Tambahkan `POST /:id/watchlist` (`requireAuth(db)`): validasi `id` integer positif (400), cek eksistensi problem di tabel `problems` (404), jalankan `INSERT OR IGNORE INTO problem_watchlist (user_id, problem_id) VALUES (?, ?)`, return `{ in_watchlist: true }` (200).
  - Tambahkan `DELETE /:id/watchlist` (`requireAuth(db)`): validasi `id` integer positif (400), cek eksistensi problem di tabel `problems` (404), jalankan `DELETE FROM problem_watchlist WHERE user_id = ? AND problem_id = ?`, return `{ in_watchlist: false }` (200).

**Step 4: Run tests to verify GREEN**

Run:
```bash
cd /data/home/kmpanjat && npx vitest run tests/watchlist.test.ts && npm test
```
Expected: `tests/watchlist.test.ts` 4 passed; full suite **12 test files, 68 tests passed**.

**Step 5: Commit**

Tulis pesan commit ke `$TMPDIR/kmpanjat-commit-msg.txt` (`feat(api): add problem watchlist table/routes and my_status filters`), lalu commit:
```bash
cd /data/home/kmpanjat && git add src/db/schema.ts src/routes/problems.ts tests/watchlist.test.ts && git commit -F "$TMPDIR/kmpanjat-commit-msg.txt" && git status --short
```

---

### Task 2: Frontend Types, API Client & Sentralisasi Label Hold (`Start / Tangan / Kaki / Top`)

**Objective:** Tambah tipe & helper API watchlist/`my_status`, serta satukan label hold `Start / Tangan / Kaki / Top` di seluruh UI.

**Files:**
- Create: `web/src/lib/holdRoles.ts`
- Modify: `web/src/types.ts`
- Modify: `web/src/api.ts`
- Modify: `web/src/components/WallCanvas.tsx`
- Modify: `web/src/pages/ProblemCreatePage.tsx`
- Modify: `web/src/pages/ProblemViewPage.tsx`

**Step 1: Buat `web/src/lib/holdRoles.ts`**

```ts
import type { HoldRole } from '../types.ts';

export const HOLD_ROLE_LABELS: Record<HoldRole, string> = {
  start: 'Start',
  hand: 'Tangan',
  foot: 'Kaki',
  top: 'Top',
};
```

**Step 2: Update `web/src/types.ts` dan `web/src/api.ts`**

- Di `web/src/types.ts`:
  - Tambahkan `export type MyProblemStatus = 'flashed' | 'sent' | 'tried' | null;`
  - Pada `ProblemSummary`, tambahkan:
    ```ts
    in_watchlist?: boolean;
    my_status?: MyProblemStatus;
    ```
- Di `web/src/api.ts`:
  - Di `listProblems`, tambahkan parameter opsional `watchlist?: boolean;` dan `unsent?: boolean;` lalu set query `sp.set('watchlist', '1')` dan `sp.set('unsent', '1')` bila true.
  - Tambahkan dua method:
    ```ts
    addWatchlist(problemId: number): Promise<{ in_watchlist: boolean }> {
      return request(`/api/problems/${problemId}/watchlist`, { method: 'POST' });
    },
    removeWatchlist(problemId: number): Promise<{ in_watchlist: boolean }> {
      return request(`/api/problems/${problemId}/watchlist`, { method: 'DELETE' });
    },
    ```

**Step 3: Pakai `HOLD_ROLE_LABELS` di `WallCanvas.tsx`, `ProblemCreatePage.tsx`, `ProblemViewPage.tsx`**

- `web/src/components/WallCanvas.tsx`: import `HOLD_ROLE_LABELS`, ganti teks legend `Start`, `Hand`, `Foot`, `Top` memakai `HOLD_ROLE_LABELS.start`, `HOLD_ROLE_LABELS.hand`, `HOLD_ROLE_LABELS.foot`, `HOLD_ROLE_LABELS.top`.
- `web/src/pages/ProblemCreatePage.tsx`: import `HOLD_ROLE_LABELS`, update `ROLE_OPTIONS` memakai `HOLD_ROLE_LABELS.start/hand/foot/top`.
- `web/src/pages/ProblemViewPage.tsx`: import `HOLD_ROLE_LABELS`, ganti `({h.role}` di daftar `Urutan Hold (Add-On)` menjadi `({HOLD_ROLE_LABELS[h.role]}`.

**Step 4: Verifikasi build & grep**

Run:
```bash
cd /data/home/kmpanjat && npm run build && npm test
```
Expected: build sukses, 68/68 tests lulus.

**Step 5: Commit**

Tulis pesan commit ke `$TMPDIR/kmpanjat-commit-msg.txt` (`feat(web): add watchlist api types and localize hold labels to Start/Tangan/Kaki/Top`), lalu commit:
```bash
cd /data/home/kmpanjat && git add web/src/lib/holdRoles.ts web/src/types.ts web/src/api.ts web/src/components/WallCanvas.tsx web/src/pages/ProblemCreatePage.tsx web/src/pages/ProblemViewPage.tsx && git commit -F "$TMPDIR/kmpanjat-commit-msg.txt" && git status --short
```

---

### Task 3: Browse Page — URL Filter Persistence, Search Debounce, Watchlist & Status Send UI

**Objective:** Persist filter di URL (`useSearchParams`), tambah debounce search 250 ms tanpa kedip, tombol Reset Filter di empty state, filter `Watchlist` & `Belum Send`, badge status pribadi, dan tombol bookmark langsung di kartu/baris jalur.

**Files:**
- Modify: `web/src/App.tsx`
- Modify: `web/src/pages/WallBrowsePage.tsx`
- Modify: `web/src/styles.css`

**Step 1: Pass `user` dan `onOpenAuth` ke `WallBrowsePage` di `web/src/App.tsx`**

Ubah route `/w/:slug`:
```tsx
<Route
  path="/w/:slug"
  element={
    <WallBrowsePage
      user={user}
      wallData={wallData}
      onOpenAuth={() => setAuthOpen(true)}
    />
  }
/>
```

**Step 2: Implementasikan pembaruan di `web/src/pages/WallBrowsePage.tsx`**

- Terima props `{ user, wallData, onOpenAuth }: WallBrowsePageProps`.
- Gunakan `const [searchParams, setSearchParams] = useSearchParams();` untuk membaca & menulis parameter URL:
  - `q`: `searchParams.get('q') ?? ''`
  - `gradeId`: parse integer positif dari `searchParams.get('grade')`, fallback `''`
  - `mode`: `'normal' | 'addon' | ''` dari `searchParams.get('mode')`
  - `unclaimedFa`: `searchParams.get('fa') === '1'`
  - `watchlistOnly`: `searchParams.get('watchlist') === '1'`
  - `unsentOnly`: `searchParams.get('unsent') === '1'`
  - `sort`: `'newest' | 'sends' | 'grade_asc' | 'grade_desc'` dari `searchParams.get('sort')` (default `'newest'`)
- Buat helper `updateParam(key: string, value: string | null)` yang menyalin `new URLSearchParams(searchParams)`, set/delete key, lalu `setSearchParams(next, { replace: true })`.
- Untuk search box: gunakan state lokal `searchInput` (inisialisasi dari `q`), sinkronkan saat URL `q` berubah eksternal, dan jalankan `useEffect` dengan `setTimeout(..., 250)` yang memanggil `updateParam('q', trimmed || null)` hanya jika berbeda dari `q`.
- Refetch `api.listProblems('xwasi', { grade_id, mode, unclaimed_fa, watchlist: watchlistOnly, unsent: unsentOnly, q, sort })` dengan dependency termasuk `user?.id`. Jangan kosongkan daftar jalur lama saat refetch berjalan (gunakan `hasLoaded` boolean: hanya tampilkan `Memuat jalur...` pada load awal; saat refetch berikutnya tampilkan status halus di counter `Memuat...`).
- Tambahkan tombol filter chip:
  - `Watchlist`: jika `!user`, klik memanggil `onOpenAuth()`; jika sudah login, toggle `updateParam('watchlist', watchlistOnly ? null : '1')`.
  - `Belum Send` (tampil saat `user` ada): toggle `updateParam('unsent', unsentOnly ? null : '1')`.
- Tambahkan fungsi `toggleWatchlist(e, problem)` yang menjalankan `e.preventDefault(); e.stopPropagation();`:
  - Jika `!user`, panggil `onOpenAuth()` dan return.
  - Optimistic update `in_watchlist` di state `problems` (dan jika `watchlistOnly` aktif serta di-unsave, hapus item dari list), panggil `api.addWatchlist` atau `api.removeWatchlist`, rollback + set error bila gagal.
- Pada tampilan **Card** dan **List**:
  - Tampilkan badge status pribadi bila `p.my_status` bukan `null`:
    - `'flashed'` → `<span className="tag-pill status-pill-flash">Flash</span>`
    - `'sent'` → `<span className="tag-pill status-pill-send">Send</span>`
    - `'tried'` → `<span className="tag-pill status-pill-try">Try</span>`
  - Tampilkan tombol bookmark (`.watchlist-icon-btn` dengan ikon bintang/bookmark SVG, `aria-label`, `aria-pressed={Boolean(p.in_watchlist)}`, `title`) di pojok kartu & di baris list.
- Pada empty state (`problems.length === 0`):
  - Cek `hasActiveFilters = Boolean(q || gradeId !== '' || mode !== '' || unclaimedFa || watchlistOnly || unsentOnly)`.
  - Jika `hasActiveFilters`: tampilkan pesan khusus (mis. bila `watchlistOnly && !user`: *"Masuk untuk melihat watchlist jalur kamu."* + tombol `Masuk`; bila lainnya: *"Tidak ada jalur yang cocok dengan filter ini."* + tombol **`Reset Filter`** yang menjalankan `setSearchParams({}, { replace: true })` dan mengosongkan `searchInput`).
  - Jika `!hasActiveFilters`: tampilkan *"Belum ada jalur di wall ini."* + link `Buat Jalur Pertama`.

**Step 3: Tambah CSS untuk status badge & tombol watchlist di `web/src/styles.css`**

Tambahkan style:
- `.status-pill-flash`: `background: rgba(250, 204, 21, 0.18); color: #facc15; border: 1px solid rgba(250, 204, 21, 0.35);`
- `.status-pill-send`: `background: rgba(56, 189, 248, 0.16); color: #38bdf8; border: 1px solid rgba(56, 189, 248, 0.35);`
- `.status-pill-try`: `background: var(--surface-2); color: var(--muted); border: 1px solid var(--border);`
- `.watchlist-icon-btn`: tombol bookmark `min-width: 36px; min-height: 36px;` (di mobile `40×40px` di Task 5), rounded, transparan/surface-2, aktif berwarna `var(--warning)` (`#facc15`) dengan fill solid.

**Step 4: Build & test**

Run:
```bash
cd /data/home/kmpanjat && npm run build && npm test
```
Expected: build sukses, 68/68 tests lulus.

**Step 5: Commit**

Tulis pesan commit ke `$TMPDIR/kmpanjat-commit-msg.txt` (`feat(web): persist browse filters in URL, debounce search, add watchlist and my_status UI`), lalu commit:
```bash
cd /data/home/kmpanjat && git add web/src/App.tsx web/src/pages/WallBrowsePage.tsx web/src/styles.css && git commit -F "$TMPDIR/kmpanjat-commit-msg.txt" && git status --short
```

---

### Task 4: Detail Page — Tombol Watchlist, Konfirmasi Arsip, Batal Mode Try & Link Balik 404

**Objective:** Tambah toggle Watchlist di halaman detail jalur, konfirmasi 2-langkah sebelum arsip, tombol `Batal` keluar dari mode pilih hold jatuh, dan link kembali ke daftar jalur pada state 404/error.

**Files:**
- Modify: `web/src/pages/ProblemViewPage.tsx`

**Step 1: Implementasikan perubahan di `web/src/pages/ProblemViewPage.tsx`**

1. State baru:
   - `const [watchlistBusy, setWatchlistBusy] = useState(false);`
   - `const [confirmArchive, setConfirmArchive] = useState(false);`
   - `const [archiving, setArchiving] = useState(false);`
2. Handler `handleToggleWatchlist()`:
   - Jika `!problem` return; jika `!user`, panggil `onOpenAuth()` dan return.
   - Toggle via `problem.in_watchlist ? api.removeWatchlist(problem.id) : api.addWatchlist(problem.id)`, update `problem.in_watchlist` dan tampilkan `feedback` singkat (`Disimpan ke Watchlist.` / `Dihapus dari Watchlist.`).
3. Perbarui blok 404 / error saat `!problem || !currentSnapshot`:
   ```tsx
   if (!problem || !currentSnapshot) {
     return (
       <div className="stack">
         <div className="error-box">{error ?? 'Jalur tidak ditemukan'}</div>
         <div>
           <Link to="/w/xwasi" className="btn btn-sm">
             ← Kembali ke Daftar Jalur
           </Link>
         </div>
       </div>
     );
   }
   ```
4. Pada mode `Try` (`pickingFellHold === true`):
   - Tampilkan tombol `Batal` di baris info fell-hold (atau tepat di samping tombol `Simpan Try`) yang menjalankan `setPickingFellHold(false); setFellHoldId(null);`.
5. Pada baris aksi bawah (`Remix Jalur Ini` + `Arsipkan`):
   - Tambahkan tombol Watchlist (`{problem.in_watchlist ? '★ Tersimpan' : '☆ Watchlist'}` atau ikon SVG bookmark + label `Tersimpan` / `Watchlist`, class `btn ${problem.in_watchlist ? 'btn-watchlist-active' : ''}`).
   - Untuk `canManage`:
     - Jika `problem.status === 'active'` dan `!confirmArchive`: klik tombol `Arsipkan` hanya menjalankan `setConfirmArchive(true)`.
     - Saat `confirmArchive` true: tampilkan `.warn-box` dengan teks `"Arsipkan jalur ini? Jalur tidak akan tampil di daftar aktif."` + tombol `Ya, Arsipkan` (memanggil `toggleArchive()`, lalu `setConfirmArchive(false)`) dan `Batal` (`setConfirmArchive(false)`).
     - Jika `problem.status === 'archived'`: tombol `Aktifkan Lagi` langsung memanggil `toggleArchive()`.
   - Ubah juga link `← Jalur` di kiri atas: tetap `<Link to="/w/xwasi">`? Lebih baik cek `window.history.length > 1`: gunakan `<button type="button" className="btn btn-sm" onClick={() => (window.history.length > 1 ? navigate(-1) : navigate('/w/xwasi'))}>← Jalur</button>` — sehingga kembali ke daftar jalur **mempertahankan filter URL sebelumnya**! (Tetap jaga fallback `/w/xwasi` kalau user buka direct link di tab baru.)

**Step 2: Build & test**

Run:
```bash
cd /data/home/kmpanjat && npm run build && npm test
```
Expected: build sukses, 68/68 tests lulus.

**Step 3: Commit**

Tulis pesan commit ke `$TMPDIR/kmpanjat-commit-msg.txt` (`feat(web): add detail watchlist toggle, archive confirmation, try cancel, and 404 back link`), lalu commit:
```bash
cd /data/home/kmpanjat && git add web/src/pages/ProblemViewPage.tsx && git commit -F "$TMPDIR/kmpanjat-commit-msg.txt" && git status --short
```

---

### Task 5: Audit Batch 1 — Desktop Wheel Zoom Fix, `AuthModal` Esc/Dialog, Konfirmasi Logout, Header Multi-Panel, `:focus-visible` & Mobile Touch Targets

**Objective:** Tutup semua temuan teknis & aksesibilitas Audit Batch 1 agar nyaman dipakai dengan mouse/keyboard di desktop maupun jempol di mobile.

**Files:**
- Modify: `web/src/components/WallCanvas.tsx`
- Modify: `web/src/components/AuthModal.tsx`
- Modify: `web/src/App.tsx`
- Modify: `web/src/styles.css`

**Step 1: Fix desktop wheel zoom di `web/src/components/WallCanvas.tsx`**

- Hapus prop `onWheel={handleWheel}` dari `.wall-canvas-wrap` dan hapus fungsi `handleWheel` lama (serta import `type WheelEvent` jika tidak dipakai lagi).
- Tambahkan `useEffect` yang memasang native listener `{ passive: false }` pada `wrapRef.current`:
  ```ts
  useEffect(() => {
    const wrap = wrapRef.current;
    if (!wrap) return;
    function onWheel(e: globalThis.WheelEvent) {
      if (!e.ctrlKey && !e.metaKey) return;
      e.preventDefault();
      const box = wrap.getBoundingClientRect();
      const cx = e.clientX - box.left;
      const cy = e.clientY - box.top;
      const factor = e.deltaY < 0 ? 1.15 : 0.87;
      setTransform((prev) => zoomAroundPoint(prev, factor, cx, cy, box.width, box.height));
    }
    wrap.addEventListener('wheel', onWheel, { passive: false });
    return () => wrap.removeEventListener('wheel', onWheel);
  }, []);
  ```
- Scroll biasa di atas canvas kini 100% men-scroll halaman; `Ctrl+Wheel` / pinch-trackpad (`ctrlKey === true`) men-zoom canvas tanpa scroll halaman.

**Step 2: Tambah `Escape` close & atribut dialog di `web/src/components/AuthModal.tsx`**

- Tambah `useEffect` saat `open` true untuk mendengarkan `keydown` -> jika `e.key === 'Escape'`, panggil `onClose()`.
- Pada `.modal-card`, tambahkan `role="dialog"`, `aria-modal="true"`, `aria-labelledby="auth-modal-title"`, dan `id="auth-modal-title"` pada elemen `<strong>`.

**Step 3: Perbaiki subtext header multi-panel & konfirmasi logout di `web/src/App.tsx`**

- Header subtext:
  ```tsx
  <span className="brand-sub">
    {wallData?.active_snapshots && wallData.active_snapshots.length > 1
      ? `${wallData.active_snapshots.length} papan • ${wallData.holds.length} hold`
      : wallData?.active_snapshot
        ? `Snapshot v${wallData.active_snapshot.version} • ${wallData.holds.length} hold`
        : 'Belum ada foto wall'}
  </span>
  ```
- Konfirmasi logout inline:
  - Tambah state `const [confirmLogout, setConfirmLogout] = useState(false);`.
  - Reset `setConfirmLogout(false)` saat logout selesai atau saat `user` berubah.
  - Saat `user` login dan `!confirmLogout`: klik `.user-pill` hanya memanggil `setConfirmLogout(true)`.
  - Saat `confirmLogout` true: render blok kompak `.logout-confirm`:
    ```tsx
    <div className="logout-confirm row" role="group" aria-label="Konfirmasi keluar">
      <button
        type="button"
        className="btn btn-danger btn-sm"
        onClick={() => {
          setConfirmLogout(false);
          void handleLogout();
        }}
      >
        Keluar
      </button>
      <button
        type="button"
        className="btn btn-sm"
        onClick={() => setConfirmLogout(false)}
      >
        Batal
      </button>
    </div>
    ```

**Step 4: `:focus-visible` & touch target mobile di `web/src/styles.css`**

- Tambahkan `:focus-visible` global untuk elemen interaktif:
  ```css
  a:focus-visible,
  button:focus-visible,
  select:focus-visible,
  summary:focus-visible,
  [tabindex]:focus-visible {
    outline: 2px solid var(--primary);
    outline-offset: 2px;
  }
  ```
- Perbesar touch target di mobile base CSS (sebelum `@media (min-width: 900px)`):
  - `.btn-sm`: `min-height: 40px;` (di `@media (min-width: 900px)` boleh tetap `min-height: 36px;` biar ramping di desktop).
  - `.view-toggle-btn`: `min-width: 40px; min-height: 38px; width: 40px; height: 38px;` (desktop `34×32px`).
  - `.wall-zoom-icon-btn`: `width: 40px; height: 40px;` (desktop `36×36px`).
  - `.watchlist-icon-btn`: `min-width: 40px; min-height: 40px;` (desktop `34×34px`).
  - `.btn-watchlist-active`: `border-color: rgba(250, 204, 21, 0.45); color: #facc15; background: rgba(250, 204, 21, 0.12);`

**Step 5: Build & test**

Run:
```bash
cd /data/home/kmpanjat && npm run build && npm test
```
Expected: build sukses, 68/68 tests lulus.

**Step 6: Commit**

Tulis pesan commit ke `$TMPDIR/kmpanjat-commit-msg.txt` (`fix(web): gate desktop wheel zoom with Ctrl, add modal Esc, logout confirm, focus-visible, and touch targets`), lalu commit:
```bash
cd /data/home/kmpanjat && git add web/src/components/WallCanvas.tsx web/src/components/AuthModal.tsx web/src/App.tsx web/src/styles.css && git commit -F "$TMPDIR/kmpanjat-commit-msg.txt" && git status --short
```

---

### Task 6: Isolated Runtime & Viewport Verification + Review Brief

**Objective:** Verifikasi menyeluruh pada salinan scratch DB (tanpa menyentuh DB live) pada viewport `360×740` dan `1280×800`, lalu tulis review brief di `.hermes/plans/review-brief-watchlist-audit-batch1.md`.

**Files:**
- Create: `.hermes/plans/review-brief-watchlist-audit-batch1.md`

**Step 1: Jalankan Acceptance Checklist**

1. `npm run build` lulus tanpa error TypeScript/Vite.
2. `npm test` lulus **12 test files, 68 tests passed**.
3. Grep label lama di UI:
   ```bash
   cd /data/home/kmpanjat && grep -rnE ">\s*(Hand|Foot)\s*<|label:\s*'(Hand|Foot)'" web/src/ || true
   ```
   Expected: output kosong (0 match).
4. Verifikasi terisolasi di Chromium (`browser_exec`) menggunakan salinan DB via `sqlite3.connect(live_db).backup(dst)` + server scratch di port sementara (mis. `:3459`, dibersihkan di `finally` bersama `shutil.rmtree`):
   - **Mobile `360×740`**:
     - `overflowX === false` di `/w/xwasi`, `/w/xwasi/p/<id>`, `/w/xwasi/create`, `/w/xwasi/leaderboard`.
     - `.view-toggle-btn` tinggi `>= 38px`, `.btn-sm` tinggi `>= 40px`, `.wall-zoom-icon-btn` `>= 40px`.
     - Header menampilkan `2 papan • <N> hold` saat 2 panel aktif.
   - **Desktop `1280×800`**:
     - `AuthModal`: buka → tekan `Escape` → modal tertutup (`stillOpenAfterEsc === false`), atribut `role="dialog"` & `aria-modal="true"` ada.
     - Register akun uji di DB scratch → klik `.user-pill` → muncul tombol konfirmasi `Keluar` & `Batal` (tidak langsung logout).
     - Toggle Watchlist di list & detail → filter `?watchlist=1` menampilkan jalur tersimpan; reload & Back dari detail mempertahankan query URL filter (`?grade=...` / `?watchlist=1`).
     - Log `Send` → kembali ke `/w/xwasi` → badge `Send` muncul pada jalur tersebut, dan filter `Belum Send` (`?unsent=1`) menyembunyikannya.
     - Di `/w/xwasi/create`: legend & brush menampilkan `Start`, `Tangan`, `Kaki`, `Top`.
     - Di `/w/xwasi/p/99999`: muncul tombol/link `← Kembali ke Daftar Jalur`.
     - `overflowX === false`, `window.__qa_errors` kosong.
   - Pastikan `sha256sum /data/home/kmpanjat/data/kmpanjat.db` identik sebelum & sesudah uji scratch.

**Step 2: Tulis Review Brief & Handoff**

Simpan `.hermes/plans/review-brief-watchlist-audit-batch1.md` berisi hasil per item Acceptance Checklist (angka observasi nyata), deviasi (jika ada), hal yang belum diuji, dan perintah re-verify read-only. Commit review brief, lalu serahkan ke tahap Review dengan status **"verified per-task, not reviewed"**.

---

## Risks & Tradeoffs

- **Migrasi DB live:** `CREATE TABLE IF NOT EXISTS problem_watchlist` bersifat additive & idempotent saat `openDatabase()` jalan. DB live belum akan punya tabel itu sampai proses `kmpanjat` di `:3456` di-restart setelah review disetujui.
- **Watchlist untuk guest:** Memilih login-required (sinkron antar device) daripada `localStorage` terpisah agar tidak membingungkan saat user login belakangan.
- **Edit Jalur & Undo Attempt:** Sengaja belum dimasukkan di paket ini sesuai pilihan cakupan (masuk paket lanjutan bersama riwayat beta per jalur jika diinginkan).
