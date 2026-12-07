# Boulder XWASI: Overlapping Holds, Smart Hit-Testing & Admin Calibration Modes Implementation Plan

> **For Hermes (Executor):** Execute this plan **one task at a time** starting at Task 0, with one git commit per task. **Rule:** if a task fails 2x, STOP and report — do not improvise outside the plan. Recommended execution model: `/model river` (fast/cheap); review on `/model berat` (or `opus5`).

**Goal:** Memperbaiki interaksi hold bertumpuk (seperti poin kecil di bawah/dalam volume besar) di Admin Kalibrasi dan tab Buat, mengaktifkan edit penuh (pilih, geser posisi, ubah ukuran, hapus satuan) untuk draft auto-deteksi maupun hold tersimpan, serta mencegah detektor backend menggugurkan hold kecil di area volume besar.

**Architecture:**
1. Backend (`src/services/holdDetector.ts`, `src/routes/holds.ts`): Deduplikasi kandidat membedakan duplikat berukuran mirip (`areaRatio >= 0.35`) dari hold kecil yang menumpang/berdekatan dengan volume besar (`areaRatio < 0.35`), plus endpoint baru `DELETE /api/holds/:holdId` (menolak dengan `409` bila hold dipakai di `problem_holds` atau `attempts.fell_hold_id`).
2. Geometry & Canvas (`web/src/lib/canvasMath.ts`, `web/src/lib/stagedHolds.ts`, `web/src/components/WallCanvas.tsx`): Render `holds` dan `stagedHolds` terurut dari luas terbesar ke terkecil (hold kecil selalu di layer atas, hold aktif/sedang diedit paling atas), menghapus hit-box bloat `1.4x–1.45x` diganti padding konstan berbasis piksel layar (`computeTouchMetrics`), memusatkan pemilihan klik lewat `pickHoldAtPoint` (area terkecil menang saat tumpang tindih), serta menambah drag posisi hold tersimpan (`draggableHoldId`, `onHoldMove`, `onHoldMoveEnd`) dengan 1 request `PATCH` saat `pointerup`.
3. Admin Kalibrasi (`web/src/pages/AdminPage.tsx`): Memisahkan 3 chip mode tegas — `+ Tambah` (tap menembus hold lain untuk menaruh titik baru di dalam area volume), `Edit` (tap draft biru/merah maupun hold tersimpan untuk memilih, drag pindah posisi, ubah ukuran, tolak/pulihkan, atau hapus satuan dengan konfirmasi), dan `Tolak Cepat` (saat ada draft) / `Toggle Dilepas` (saat tidak ada draft).

**Tech Stack:** Node.js 22 (`node:sqlite`), Hono 4, Zod, Vitest 3, React 19, React Router 7, TypeScript 5.8, Vite 6.

---

## Grounding & Baseline (Verified Before Planning)

- **Repo:** `/data/home/kmpanjat` (branch `main`, baseline commit `8df39db`, working tree clean).
- **Git config:** `user.name = Nafis`, `user.email = alinafis1337@gmail.com`.
- **Test harness:** `npm test` (`vitest run`) — baseline **12 test files, 68 tests passed**.
- **Schema check (`src/db/schema.ts`):** Hanya `problem_holds.hold_id` dan `attempts.fell_hold_id` yang mereferensikan `wall_holds(id)`. Tidak diperlukan migrasi skema DB.
- **Root causes verified from source:**
  - `web/src/pages/AdminPage.tsx`: `handleStagedHoldClick` hanya memanggil `toggleRejected()`; tidak ada cara memilih draft hasil `Auto-Deteksi Hold` untuk digeser/diubah ukuran, dan `selectedHold` belum mendukung drag `(x, y)` atau hapus satuan.
  - `web/src/components/WallCanvas.tsx`: `holds` dan `stagedHolds` dirender sesuai urutan array (bukan besar→kecil), tiap `<g>` memasang elips hit-box transparan `rx * 1.45` / `rx * 1.4` dengan `e.stopPropagation()` (bahkan untuk draft `rejected`), sehingga volume besar memblokir klik hold kecil di bawahnya baik di Admin maupun di `ProblemCreatePage`.
  - `src/services/holdDetector.ts`: Loop deduplikasi (`normEllipseDist < 0.85` / `distNorm < max(radius) * 0.78`) dan `existingHolds` check (`distNorm < max(radius) * 0.65`) menggugurkan hold kecil yang jatuh di area volume besar.
- **Note on intermediate test counts:** Angka total tes per task di bawah dihitung manual dari baseline `68` (`+2`, `+2`, `+5`, `+2` = `79`); bila ada selisih 1 karena penyesuaian kecil, patokan utamanya adalah nama test `✓`/`FAIL` yang cocok.

---

### Task 0: Commit Baseline Plan File

**Objective:** Pastikan baseline test lulus dan commit file plan ini ke repo sebagai acuan review.

**Files:**
- Track: `.hermes/plans/2026-12-07_170000-overlapping-holds-admin-edit.md`

**Step 1: Verifikasi baseline test**

Run:
```bash
cd /data/home/kmpanjat && npm test
```
Expected: `Test Files 12 passed (12)`, `Tests 68 passed (68)`.

**Step 2: Commit plan**

Tulis pesan commit ke `$TMPDIR/kmpanjat-commit-msg.txt` (`docs(plan): add overlapping holds, smart hit-testing, and admin calibration plan`), tunggu `verified: true`, lalu jalankan di turn berikutnya:
```bash
cd /data/home/kmpanjat && git add .hermes/plans/2026-12-07_170000-overlapping-holds-admin-edit.md && git commit -F "$TMPDIR/kmpanjat-commit-msg.txt" && git status --short
```
Expected: working tree clean.

---

### Task 1: Backend — Pertahankan Hold Kecil di Area Volume Besar pada `holdDetector.ts`

**Objective:** Ubah deduplikasi kandidat dan filter `existingHolds` di `src/services/holdDetector.ts` agar hold kecil di tepi/dalam volume besar (`areaRatio < 0.35`) tidak dibuang, sementara box duplikat berukuran mirip tetap dibuang.

**Files:**
- Modify: `tests/hold-detector.test.ts`
- Modify: `src/services/holdDetector.ts:160-192`

**Step 1: Write failing tests (`tests/hold-detector.test.ts`)**

Tambahkan 2 test case di dalam `describe('hold auto-detection parser and route', ...)` sebelum `describe('POST /api/snapshots/:snapshotId/detect-holds', ...)`:

```ts
  it('keeps a small hold nested inside or under a large volume instead of deduplicating it away', () => {
    const raw = JSON.stringify([
      { box_2d: [200, 200, 460, 460] }, // large red volume (260x260)
      { box_2d: [410, 300, 446, 336] }, // small yellow hold tucked under bottom edge (36x36)
      { box_2d: [206, 204, 456, 458] }, // near-identical duplicate of large volume -> dropped
    ]);
    const { candidates } = parseAndFilterDetections(raw, 1000, 1500);
    expect(candidates).toHaveLength(2);
    expect(candidates.some((c) => c.x > 0.3 && c.x < 0.34 && c.y > 0.41 && c.y < 0.45)).toBe(true);
  });

  it('does not skip a small detected hold just because a large existing volume covers its vicinity', () => {
    const raw = JSON.stringify([
      { box_2d: [410, 300, 446, 336] }, // small hold at (0.318, 0.428), radius ~0.019
    ]);
    const { candidates, skippedExisting } = parseAndFilterDetections(raw, 1000, 1000, [
      { x: 0.33, y: 0.38, radius: 0.08 }, // existing large volume nearby
    ]);
    expect(skippedExisting).toBe(0);
    expect(candidates).toHaveLength(1);
  });
```

**Step 2: Run test to verify failure**

Run:
```bash
cd /data/home/kmpanjat && npx vitest run tests/hold-detector.test.ts
```
Expected: FAIL — kedua test baru gagal (`expected [ ... ] to have a length of 2 but got 1`, dan `expected 1 to be 0`).

**Step 3: Implement minimal change (`src/services/holdDetector.ts`)**

Ganti blok deduplikasi & `existingHolds` (sekitar baris 163–191) di `src/services/holdDetector.ts` menjadi:

```ts
  // Deduplicate overlapping candidates of similar size, while preserving small holds
  // mounted on or tucked beneath a much larger volume (area ratio < 0.35).
  const deduped: DetectedHoldCandidate[] = [];
  for (const cand of rawCandidates) {
    const candArea = cand.rx * cand.ry;
    const overlapsCandidate = deduped.some((kept) => {
      const keptArea = kept.rx * kept.ry;
      const maxArea = Math.max(candArea, keptArea);
      const minArea = Math.min(candArea, keptArea);
      const areaRatio = maxArea > 0 ? minArea / maxArea : 1;

      if (areaRatio < 0.35) {
        return false;
      }

      if (distNorm(cand, kept) < Math.max(cand.radius, kept.radius) * 0.78) {
        return true;
      }
      const larger = keptArea >= candArea ? kept : cand;
      const smaller = keptArea >= candArea ? cand : kept;
      const normEllipseDist =
        ((smaller.x - larger.x) / larger.rx) ** 2 + ((smaller.y - larger.y) / larger.ry) ** 2;
      return normEllipseDist < 0.85;
    });
    if (!overlapsCandidate) {
      deduped.push(cand);
    }
  }

  // Filter out candidates already matching an active hold in DB
  let skippedExisting = 0;
  const candidates: DetectedHoldCandidate[] = [];
  for (const cand of deduped) {
    const matchesExisting = existingHolds.some((ex) => {
      const minR = Math.min(cand.radius, ex.radius);
      const maxR = Math.max(cand.radius, ex.radius);
      const dist = distNorm(cand, ex);
      if (maxR > 0 && minR / maxR < 0.55) {
        return dist < minR * 0.5;
      }
      return dist < maxR * 0.65;
    });
    if (matchesExisting) {
      skippedExisting += 1;
    } else {
      candidates.push(cand);
    }
  }
```

**Step 4: Run tests to verify pass**

Run:
```bash
cd /data/home/kmpanjat && npx vitest run tests/hold-detector.test.ts && npm test
```
Expected: `tests/hold-detector.test.ts` 7 passed; full suite 12 files, 70 passed.

**Step 5: Commit**

Tulis pesan commit ke `$TMPDIR/kmpanjat-commit-msg.txt` (`fix(detector): preserve small holds nested near large volumes`), tunggu `verified: true`, lalu jalankan di turn berikutnya:
```bash
cd /data/home/kmpanjat && git add src/services/holdDetector.ts tests/hold-detector.test.ts && git commit -F "$TMPDIR/kmpanjat-commit-msg.txt" && git status --short
```

---

### Task 2: Backend & API Client — Endpoint Hapus Hold Satuan `DELETE /api/holds/:holdId`

**Objective:** Tambahkan `DELETE /api/holds/:holdId` (admin-only, tolak `409` bila hold dipakai jalur/attempt) beserta wrapper `api.deleteHold(holdId)`.

**Files:**
- Modify: `tests/holds-grades.test.ts`
- Modify: `src/routes/holds.ts:356-419`
- Modify: `web/src/api.ts:143-160`

**Step 1: Write failing tests (`tests/holds-grades.test.ts`)**

Tambahkan 2 test case di dalam `describe('wall holds catalog and custom grades routes', ...)` setelah test `allows admin to patch hold coordinates and toggle status`:

```ts
  it('allows admin to delete a single unused hold and rejects non-admin/invalid/missing', async () => {
    const createRes = await app.request(`/api/snapshots/${snapshotId}/holds`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({ x: 0.4, y: 0.4, radius: 0.025 }),
    });
    const holdId = ((await createRes.json()) as { holds: Array<{ id: number }> }).holds[0]!.id;

    const forbidden = await app.request(`/api/holds/${holdId}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${climberToken}` },
    });
    expect(forbidden.status).toBe(403);

    const badId = await app.request('/api/holds/abc', {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    expect(badId.status).toBe(400);

    const delOk = await app.request(`/api/holds/${holdId}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    expect(delOk.status).toBe(200);
    expect(await delOk.json()).toEqual({ ok: true, id: holdId });

    const missing = await app.request(`/api/holds/${holdId}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    expect(missing.status).toBe(404);
  });

  it('refuses deleting a single hold with 409 when referenced by problem_holds or attempts', async () => {
    const createRes = await app.request(`/api/snapshots/${snapshotId}/holds`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({
        holds: [
          { x: 0.2, y: 0.2, radius: 0.025 },
          { x: 0.8, y: 0.8, radius: 0.025 },
        ],
      }),
    });
    const created = ((await createRes.json()) as { holds: Array<{ id: number }> }).holds;
    const holdInProblem = created[0]!.id;
    const holdInAttempt = created[1]!.id;

    const wall = db.prepare("SELECT id FROM walls WHERE slug = 'xwasi'").get() as { id: number };
    const grade = db.prepare('SELECT id FROM grades WHERE wall_id = ? LIMIT 1').get(wall.id) as {
      id: number;
    };
    const user = db.prepare('SELECT id FROM users LIMIT 1').get() as { id: number };
    const probRes = db
      .prepare(
        `INSERT INTO problems (wall_id, snapshot_id, setter_id, grade_id, name, mode)
         VALUES (?, ?, ?, ?, 'HoldRefRoute', 'normal')`
      )
      .run(wall.id, snapshotId, user.id, grade.id);
    const problemId = Number(probRes.lastInsertRowid);

    db.prepare(`INSERT INTO problem_holds (problem_id, hold_id, role) VALUES (?, ?, 'start')`).run(
      problemId,
      holdInProblem
    );
    db.prepare(
      `INSERT INTO attempts (problem_id, user_id, outcome, fell_hold_id) VALUES (?, ?, 'try', ?)`
    ).run(problemId, user.id, holdInAttempt);

    const blockedProblem = await app.request(`/api/holds/${holdInProblem}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    expect(blockedProblem.status).toBe(409);

    const blockedAttempt = await app.request(`/api/holds/${holdInAttempt}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    expect(blockedAttempt.status).toBe(409);
  });
```

**Step 2: Run test to verify failure**

Run:
```bash
cd /data/home/kmpanjat && npx vitest run tests/holds-grades.test.ts
```
Expected: FAIL — `DELETE /api/holds/:holdId` mengembalikan `404` (route belum ada), sehingga assertion `403`/`200`/`409` gagal.

**Step 3: Implement `DELETE /api/holds/:holdId` (`src/routes/holds.ts`) & `api.deleteHold` (`web/src/api.ts`)**

Di `src/routes/holds.ts` dalam `createHoldRoutes(db)`, sebelum `return router;`, tambahkan:

```ts
  router.delete('/:holdId', requireAdmin(db), (c) => {
    const holdId = Number(c.req.param('holdId'));
    if (!Number.isInteger(holdId) || holdId <= 0) {
      return c.json({ error: 'holdId tidak valid' }, 400);
    }

    const existing = db.prepare('SELECT id FROM wall_holds WHERE id = ?').get(holdId) as
      | { id: number }
      | undefined;
    if (!existing) {
      return c.json({ error: 'Hold tidak ditemukan' }, 404);
    }

    const usedInProblems = db
      .prepare('SELECT COUNT(*) AS count FROM problem_holds WHERE hold_id = ?')
      .get(holdId) as { count: number };
    const usedInAttempts = db
      .prepare('SELECT COUNT(*) AS count FROM attempts WHERE fell_hold_id = ?')
      .get(holdId) as { count: number };

    if (usedInProblems.count > 0 || usedInAttempts.count > 0) {
      return c.json(
        {
          error:
            'Hold ini sudah dipakai oleh jalur atau log percobaan. Gunakan Tandai Dilepas sebagai gantinya.',
        },
        409
      );
    }

    db.prepare('DELETE FROM wall_holds WHERE id = ?').run(holdId);
    return c.json({ ok: true, id: holdId }, 200);
  });
```

Di `web/src/api.ts` tepat setelah `patchHold(...)`, tambahkan:

```ts
  deleteHold(holdId: number): Promise<{ ok: boolean; id: number }> {
    return requestJson(`/api/holds/${holdId}`, { method: 'DELETE' });
  },
```

**Step 4: Run tests to verify pass**

Run:
```bash
cd /data/home/kmpanjat && npx vitest run tests/holds-grades.test.ts && npm test
```
Expected: `tests/holds-grades.test.ts` 8 passed; full suite 12 files, 72 passed.

**Step 5: Commit**

Tulis pesan commit ke `$TMPDIR/kmpanjat-commit-msg.txt` (`feat(api): add DELETE /api/holds/:holdId for unused holds`), tunggu `verified: true`, lalu jalankan di turn berikutnya:
```bash
cd /data/home/kmpanjat && git add src/routes/holds.ts web/src/api.ts tests/holds-grades.test.ts && git commit -F "$TMPDIR/kmpanjat-commit-msg.txt" && git status --short
```

---

### Task 3: Geometry Math — Z-Order, Screen-Scaled Padding & `pickHoldAtPoint` di `canvasMath.ts`

**Objective:** Tambahkan fungsi geometri murni (`getHoldSvgMetrics`, `sortIndicesByAreaDesc`, `computeTouchMetrics`, `pickHoldAtPoint`) di `web/src/lib/canvasMath.ts` dengan unit test penuh untuk kasus volume besar + hold kecil bertumpuk.

**Files:**
- Modify: `tests/canvas-math.test.ts`
- Modify: `web/src/lib/canvasMath.ts`

**Step 1: Write failing tests (`tests/canvas-math.test.ts`)**

Update import di atas `tests/canvas-math.test.ts` untuk menambahkan `computeTouchMetrics`, `getHoldSvgMetrics`, `pickHoldAtPoint`, `sortIndicesByAreaDesc`, lalu tambahkan 5 test case berikut di akhir `describe('canvasMath', ...)`:

```ts
  it('getHoldSvgMetrics computes ellipse axes and area with minimum visual floor', () => {
    const circle = getHoldSvgMetrics({ x: 0.5, y: 0.25, radius: 0.02 }, 1000, 1200);
    expect(circle).toEqual({ cx: 500, cy: 300, rx: 20, ry: 20, area: 400 });

    const tiny = getHoldSvgMetrics({ x: 0.1, y: 0.1, radius: 0.004 }, 1000, 1000);
    expect(tiny.rx).toBe(10);
    expect(tiny.ry).toBe(10);

    const ell = getHoldSvgMetrics(
      { x: 0.5, y: 0.5, radius: 0.04, rx: 0.12, ry: 0.08 },
      1000,
      1500
    );
    expect(ell).toEqual({ cx: 500, cy: 750, rx: 120, ry: 120, area: 14400 });
  });

  it('sortIndicesByAreaDesc places largest volumes first and smallest holds last (on top)', () => {
    const items = [
      { x: 0.5, y: 0.6, radius: 0.012 }, // idx 0: small (area 144)
      { x: 0.5, y: 0.5, radius: 0.08, rx: 0.14, ry: 0.12 }, // idx 1: huge volume
      { x: 0.2, y: 0.2, radius: 0.03 }, // idx 2: medium (area 900)
      { x: 0.8, y: 0.8, radius: 0.012 }, // idx 3: small tie -> stays after idx 0
    ];
    expect(sortIndicesByAreaDesc(items, 1000, 1000)).toEqual([1, 2, 0, 3]);
  });

  it('computeTouchMetrics shrinks SVG touch padding proportionally as zoom increases', () => {
    const zoomedOut = computeTouchMetrics(360, 1000);
    const zoomedIn = computeTouchMetrics(1368, 1000);
    expect(zoomedIn.padSvg).toBeLessThan(zoomedOut.padSvg);
    expect(zoomedIn.padSvg).toBeGreaterThanOrEqual(4);
    expect(zoomedOut.padSvg).toBeLessThanOrEqual(22);
    expect(computeTouchMetrics(0, 1000)).toEqual({ padSvg: 10, tightPadSvg: 4.5, minTapSvg: 18 });
  });

  it('pickHoldAtPoint selects a small hold nested inside a large volume and avoids 1.45x volume bloat', () => {
    const volume = { key: 'vol', x: 0.5, y: 0.5, radius: 0.08, rx: 0.15, ry: 0.15 };
    const yellow = { key: 'yel', x: 0.5, y: 0.6, radius: 0.012 };
    const touch = computeTouchMetrics(1368, 1000); // ~3.8x zoom on 360px mobile

    // Tap directly on yellow hold inside volume -> yellow wins
    expect(pickHoldAtPoint({ x: 500, y: 600 }, [volume, yellow], 1000, 1000, touch)?.key).toBe('yel');
    // Tap 2 SVG units outside yellow stroke (still inside volume) -> yellow still wins via tightPadSvg
    expect(pickHoldAtPoint({ x: 514, y: 600 }, [volume, yellow], 1000, 1000, touch)?.key).toBe('yel');
    // Tap volume body away from yellow hold -> volume wins
    expect(pickHoldAtPoint({ x: 500, y: 500 }, [volume, yellow], 1000, 1000, touch)?.key).toBe('vol');
    // Tap bare wall 25 SVG units outside volume edge (500+150+25=675; old 1.45x hit-box reached 717.5) -> null
    expect(pickHoldAtPoint({ x: 500, y: 675 }, [volume, yellow], 1000, 1000, touch)).toBeNull();
  });

  it('pickHoldAtPoint grants touch forgiveness on bare wall and breaks ties by priority and distance', () => {
    const touch1x = computeTouchMetrics(360, 1000);
    const tiny = { key: 'tiny', x: 0.2, y: 0.8, radius: 0.01 };
    // 20 SVG units (~7px at 1x) off-center from tiny hold on bare wall -> still picked
    expect(pickHoldAtPoint({ x: 220, y: 800 }, [tiny], 1000, 1000, touch1x)?.key).toBe('tiny');

    // Equal-area overlapping holds -> higher priority wins
    const rejected = { key: 'rej', x: 0.5, y: 0.5, radius: 0.02, priority: 0 };
    const active = { key: 'act', x: 0.5, y: 0.5, radius: 0.02, priority: 2 };
    expect(pickHoldAtPoint({ x: 500, y: 500 }, [rejected, active], 1000, 1000, touch1x)?.key).toBe(
      'act'
    );

    // Equal-area adjacent holds -> closer center wins
    const left = { key: 'L', x: 0.48, y: 0.5, radius: 0.02 };
    const right = { key: 'R', x: 0.52, y: 0.5, radius: 0.02 };
    expect(pickHoldAtPoint({ x: 495, y: 500 }, [left, right], 1000, 1000, touch1x)?.key).toBe('L');
  });
```

**Step 2: Run test to verify failure**

Run:
```bash
cd /data/home/kmpanjat && npx vitest run tests/canvas-math.test.ts
```
Expected: FAIL — `getHoldSvgMetrics` / `sortIndicesByAreaDesc` / `computeTouchMetrics` / `pickHoldAtPoint` tidak ter-export dari `canvasMath.ts`.

**Step 3: Implement geometry helpers (`web/src/lib/canvasMath.ts`)**

Tambahkan di akhir `web/src/lib/canvasMath.ts`:

```ts
export interface HoldGeometry {
  x: number;
  y: number;
  radius: number;
  rx?: number | null;
  ry?: number | null;
}

export interface EllipseSvgMetrics {
  cx: number;
  cy: number;
  rx: number;
  ry: number;
  area: number;
}

export interface TouchMetrics {
  padSvg: number;
  tightPadSvg: number;
  minTapSvg: number;
}

export interface PickableHoldCandidate extends HoldGeometry {
  key: string;
  priority?: number;
}

export function getHoldSvgMetrics(
  hold: HoldGeometry,
  vw: number,
  vh: number
): EllipseSvgMetrics {
  const cx = hold.x * vw;
  const cy = hold.y * vh;
  const r = Math.max(hold.radius * vw, 10);
  const rx = hold.rx != null ? Math.max(hold.rx * vw, 9) : r;
  const ry = hold.ry != null ? Math.max(hold.ry * vh, 9) : r;
  return { cx, cy, rx, ry, area: rx * ry };
}

export function sortIndicesByAreaDesc<T extends HoldGeometry>(
  items: readonly T[],
  vw: number,
  vh: number
): number[] {
  return items
    .map((item, index) => ({ index, area: getHoldSvgMetrics(item, vw, vh).area }))
    .sort((a, b) => b.area - a.area || a.index - b.index)
    .map((entry) => entry.index);
}

export function computeTouchMetrics(svgWidthPx: number, vw: number): TouchMetrics {
  const safeVw = vw > 0 ? vw : 1000;
  if (svgWidthPx <= 0) {
    return { padSvg: 10, tightPadSvg: 4.5, minTapSvg: 18 };
  }
  const padSvg = clamp((10 / svgWidthPx) * safeVw, 4, 22);
  const tightPadSvg = Math.min(padSvg * 0.45, 6);
  const minTapSvg = clamp((18 / svgWidthPx) * safeVw, 12, 26);
  return { padSvg, tightPadSvg, minTapSvg };
}

export function pickHoldAtPoint<T extends PickableHoldCandidate>(
  pointSvg: { x: number; y: number },
  candidates: readonly T[],
  vw: number,
  vh: number,
  touch: TouchMetrics
): T | null {
  let bestDirect: { item: T; area: number; distSq: number; priority: number } | null = null;
  let bestPadded: { item: T; area: number; distSq: number; priority: number } | null = null;

  for (const item of candidates) {
    const m = getHoldSvgMetrics(item, vw, vh);
    const dx = pointSvg.x - m.cx;
    const dy = pointSvg.y - m.cy;
    const prio = item.priority ?? 0;

    const directRx = m.rx + touch.tightPadSvg;
    const directRy = m.ry + touch.tightPadSvg;
    const directDistSq = (dx / directRx) ** 2 + (dy / directRy) ** 2;

    if (directDistSq <= 1) {
      if (
        !bestDirect ||
        m.area < bestDirect.area - 0.01 ||
        (Math.abs(m.area - bestDirect.area) <= 0.01 &&
          (prio > bestDirect.priority ||
            (prio === bestDirect.priority && directDistSq < bestDirect.distSq)))
      ) {
        bestDirect = { item, area: m.area, distSq: directDistSq, priority: prio };
      }
      continue;
    }

    const hitRx = Math.max(m.rx + touch.padSvg, touch.minTapSvg);
    const hitRy = Math.max(m.ry + touch.padSvg, touch.minTapSvg);
    const padDistSq = (dx / hitRx) ** 2 + (dy / hitRy) ** 2;

    if (padDistSq <= 1) {
      if (
        !bestPadded ||
        padDistSq < bestPadded.distSq - 0.001 ||
        (Math.abs(padDistSq - bestPadded.distSq) <= 0.001 &&
          (m.area < bestPadded.area - 0.01 ||
            (Math.abs(m.area - bestPadded.area) <= 0.01 && prio > bestPadded.priority)))
      ) {
        bestPadded = { item, area: m.area, distSq: padDistSq, priority: prio };
      }
    }
  }

  return bestDirect?.item ?? bestPadded?.item ?? null;
}
```

**Step 4: Run tests to verify pass**

Run:
```bash
cd /data/home/kmpanjat && npx vitest run tests/canvas-math.test.ts && npm test
```
Expected: `tests/canvas-math.test.ts` 12 passed; full suite 12 files, 77 passed.

**Step 5: Commit**

Tulis pesan commit ke `$TMPDIR/kmpanjat-commit-msg.txt` (`feat(canvas): add area z-order and smart hold hit-testing helpers`), tunggu `verified: true`, lalu jalankan di turn berikutnya:
```bash
cd /data/home/kmpanjat && git add web/src/lib/canvasMath.ts tests/canvas-math.test.ts && git commit -F "$TMPDIR/kmpanjat-commit-msg.txt" && git status --short
```

---

### Task 4: Shared Helper — `scaleHoldSize` di `web/src/lib/stagedHolds.ts`

**Objective:** Ekstrak utilitas `scaleHoldSize` untuk menskalakan `radius` dan proporsi elips (`rx`/`ry`) secara konsisten untuk draft maupun hold tersimpan.

**Files:**
- Modify: `tests/staged-holds.test.ts`
- Modify: `web/src/lib/stagedHolds.ts`

**Step 1: Write failing tests (`tests/staged-holds.test.ts`)**

Import `scaleHoldSize` dari `../web/src/lib/stagedHolds.ts` dan tambahkan 2 test case di akhir `describe('stagedHolds soft-reject', ...)`:

```ts
  it('scaleHoldSize scales elliptical rx/ry proportionally and clamps to safe bounds', () => {
    const shrunk = scaleHoldSize({ radius: 0.08, rx: 0.14, ry: 0.1 }, 0.04);
    expect(shrunk).toEqual({ radius: 0.04, rx: 0.07, ry: 0.05 });

    const clampedHigh = scaleHoldSize({ radius: 0.04, rx: 0.2, ry: 0.1 }, 0.12);
    expect(clampedHigh.radius).toBe(0.12);
    expect(clampedHigh.rx).toBe(0.24);
    expect(clampedHigh.ry).toBe(0.24);
  });

  it('scaleHoldSize keeps circular holds without rx/ry unchanged as circles', () => {
    const resized = scaleHoldSize({ radius: 0.028 }, 0.014);
    expect(resized).toEqual({ radius: 0.014 });
    expect('rx' in resized).toBe(false);
    expect('ry' in resized).toBe(false);
  });
```

**Step 2: Run test to verify failure**

Run:
```bash
cd /data/home/kmpanjat && npx vitest run tests/staged-holds.test.ts
```
Expected: FAIL — `scaleHoldSize` belum ada.

**Step 3: Implement `scaleHoldSize` (`web/src/lib/stagedHolds.ts`)**

Tambahkan di akhir `web/src/lib/stagedHolds.ts`:

```ts
function round4(value: number): number {
  return Math.round(value * 10000) / 10000;
}

export function scaleHoldSize(
  hold: { radius: number; rx?: number | null; ry?: number | null },
  nextRadius: number
): { radius: number; rx?: number | null; ry?: number | null } {
  const clampedRadius = round4(Math.min(0.24, Math.max(0.008, nextRadius)));
  if (hold.rx != null || hold.ry != null) {
    const scale = hold.radius > 0 ? clampedRadius / hold.radius : 1;
    return {
      radius: clampedRadius,
      ...(hold.rx != null ? { rx: round4(Math.min(0.24, Math.max(0.006, hold.rx * scale))) } : {}),
      ...(hold.ry != null ? { ry: round4(Math.min(0.24, Math.max(0.006, hold.ry * scale))) } : {}),
    };
  }
  return { radius: clampedRadius };
}
```

**Step 4: Run tests to verify pass**

Run:
```bash
cd /data/home/kmpanjat && npx vitest run tests/staged-holds.test.ts && npm test
```
Expected: `tests/staged-holds.test.ts` 6 passed; full suite 12 files, 79 passed.

**Step 5: Commit**

Tulis pesan commit ke `$TMPDIR/kmpanjat-commit-msg.txt` (`feat(web): add scaleHoldSize helper for elliptical hold resizing`), tunggu `verified: true`, lalu jalankan di turn berikutnya:
```bash
cd /data/home/kmpanjat && git add web/src/lib/stagedHolds.ts tests/staged-holds.test.ts && git commit -F "$TMPDIR/kmpanjat-commit-msg.txt" && git status --short
```

---

### Task 5: `WallCanvas.tsx` — Render Z-Order, Smart Hit-Testing & Drag Hold Tersimpan

**Objective:** Terapkan urutan render terbesar→terkecil, routing klik terpusat via `pickHoldAtPoint` tanpa hit-box bloat `1.4x–1.45x`, serta dukungan drag posisi hold tersimpan (`draggableHoldId`, `onHoldMove`, `onHoldMoveEnd`).

**Files:**
- Modify: `web/src/components/WallCanvas.tsx`

**Step 1: Update imports & `WallCanvasProps`**

1. Import `useMemo` dari `'react'`, dan import `computeTouchMetrics`, `getHoldSvgMetrics`, `pickHoldAtPoint`, `sortIndicesByAreaDesc`, `type PickableHoldCandidate` dari `'../lib/canvasMath.ts'`.
2. Tambahkan prop opsional berikut ke `WallCanvasProps` (kompatibel penuh dengan `ProblemCreatePage.tsx` dan `ProblemViewPage.tsx`):
   - `draggableHoldId?: number | null;`
   - `onHoldMove?: (holdId: number, coords: { x: number; y: number }) => void;`
   - `onHoldMoveEnd?: (holdId: number, coords: { x: number; y: number }) => void;`
   - `includeRejectedStagedClicks?: boolean;` (default `false`)

**Step 2: Unify drag ref untuk staged hold & saved hold**

Ganti `draggingStagedRef` menjadi `draggingItemRef`:

```ts
  const draggingItemRef = useRef<
    | {
        kind: 'staged';
        index: number;
        pointerId: number;
        startClient: { x: number; y: number };
        startCoords: { x: number; y: number };
        lastCoords: { x: number; y: number };
        moved: boolean;
      }
    | {
        kind: 'hold';
        holdId: number;
        pointerId: number;
        startClient: { x: number; y: number };
        startCoords: { x: number; y: number };
        lastCoords: { x: number; y: number };
        moved: boolean;
      }
    | null
  >(null);
```

Simpan callback terbaru di ref (`dragCallbacksRef`) agar `releasePointer` yang dipanggil dari `useEffect` global (`window.addEventListener('pointerup', ...)` dengan deps `[]`) selalu memanggil callback segar tanpa stale closure:

```ts
  const dragCallbacksRef = useRef({ onActiveStagedMove, onHoldMove, onHoldMoveEnd });
  dragCallbacksRef.current = { onActiveStagedMove, onHoldMove, onHoldMoveEnd };
```

Pastikan perilaku drag berikut tepat:
- Di `handlePointerDown` saat `pointersRef.current.size === 2` (pinch start) dan di `onWindowBlur`: bila `draggingItemRef.current?.moved` dan `kind === 'hold'`, revert ke `startCoords` via `dragCallbacksRef.current.onHoldMove?.(drag.holdId, drag.startCoords)`, lalu set `draggingItemRef.current = null`.
- Di `handlePointerMove` saat `drag && drag.pointerId === e.pointerId && pointersRef.current.size === 1`:
  - Hitung `dxPx`, `dyPx`. Jika `Math.hypot(dxPx, dyPx) >= 3`, set `drag.moved = true; suppressNextClickRef.current = true;`.
  - Jika `drag.moved && svgRef.current`:
    ```ts
    const rect = svgRef.current.getBoundingClientRect();
    const nextCoords = moveNormalizedPoint(drag.startCoords, dxPx, dyPx, rect.width, rect.height);
    drag.lastCoords = nextCoords;
    if (drag.kind === 'staged') {
      dragCallbacksRef.current.onActiveStagedMove?.(drag.index, nextCoords);
    } else {
      dragCallbacksRef.current.onHoldMove?.(drag.holdId, nextCoords);
    }
    ```
- Di `releasePointer(pointerId, allowSwipe, clientX, clientY)`:
  ```ts
  const drag = draggingItemRef.current;
  const wasDragging = drag?.pointerId === pointerId;
  if (wasDragging && drag) {
    draggingItemRef.current = null;
    if (drag.moved) {
      suppressNextClickRef.current = true;
      if (drag.kind === 'hold') {
        if (allowSwipe) {
          dragCallbacksRef.current.onHoldMoveEnd?.(drag.holdId, drag.lastCoords);
        } else {
          // pointercancel -> revert preview
          dragCallbacksRef.current.onHoldMove?.(drag.holdId, drag.startCoords);
        }
      }
    }
  }
  ```
  (Gunakan `!wasDragging` di guard swipe `if (allowSwipe && isLastPointer && !wasDragging && ...)`.)

**Step 3: Centralized smart hit-testing di `handleSvgClick`**

Ganti `handleSvgClick` menjadi:

```ts
  function handleSvgClick(e: MouseEvent<SVGSVGElement>) {
    if (!consumeTapGuard()) return;
    if (!svgRef.current) return;
    const rect = svgRef.current.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;

    const norm = clientToNormalized(e.clientX, e.clientY, rect);
    const pointSvg = { x: norm.x * vw, y: norm.y * vh };

    if (onHoldClick || onStagedHoldClick) {
      type Candidate = PickableHoldCandidate &
        ({ kind: 'hold'; holdId: number } | { kind: 'staged'; index: number });
      const candidates: Candidate[] = [];

      if (onHoldClick) {
        for (const h of holds) {
          candidates.push({
            key: `hold-${h.id}`,
            kind: 'hold',
            holdId: h.id,
            x: h.x,
            y: h.y,
            radius: h.radius,
            rx: h.rx,
            ry: h.ry,
            priority: h.status === 'active' ? 1 : 0,
          });
        }
      }

      if (onStagedHoldClick) {
        stagedHolds.forEach((h, idx) => {
          if (h.rejected && !includeRejectedStagedClicks) return;
          candidates.push({
            key: `staged-${idx}`,
            kind: 'staged',
            index: idx,
            x: h.x,
            y: h.y,
            radius: h.radius,
            rx: h.rx,
            ry: h.ry,
            priority: h.rejected ? 0 : 2,
          });
        });
      }

      const touch = computeTouchMetrics(rect.width, vw);
      const hit = pickHoldAtPoint(pointSvg, candidates, vw, vh, touch);
      if (hit) {
        if (hit.kind === 'staged') {
          onStagedHoldClick?.(hit.index);
        } else {
          onHoldClick?.(hit.holdId);
        }
        return;
      }
    }

    onBackgroundClick?.(norm);
  }
```

**Step 4: Render z-order terbesar→terkecil dan hapus hit-box bloat `1.4x–1.45x`**

1. Hitung urutan render (gunakan `useMemo` di atas `return`):
   ```ts
   const orderedHoldIndices = useMemo(() => {
     const sorted = sortIndicesByAreaDesc(holds, vw, vh);
     if (draggableHoldId == null) return sorted;
     const targetPos = sorted.findIndex((idx) => holds[idx]?.id === draggableHoldId);
     if (targetPos < 0) return sorted;
     const [moved] = sorted.splice(targetPos, 1);
     sorted.push(moved!);
     return sorted;
   }, [holds, vw, vh, draggableHoldId]);

   const orderedStagedIndices = useMemo(() => {
     const sorted = sortIndicesByAreaDesc(stagedHolds, vw, vh);
     if (activeStagedIndex == null) return sorted;
     const targetPos = sorted.indexOf(activeStagedIndex);
     if (targetPos < 0) return sorted;
     const [moved] = sorted.splice(targetPos, 1);
     sorted.push(moved!);
     return sorted;
   }, [stagedHolds, vw, vh, activeStagedIndex]);
   ```
2. Pada `<svg>`:
   ```tsx
   style={{
     cursor:
       onBackgroundClick && !onHoldClick && !onStagedHoldClick
         ? 'crosshair'
         : onHoldClick || onStagedHoldClick
           ? 'pointer'
           : isZoomed
             ? 'grab'
             : 'default',
   }}
   ```
3. Pada loop `orderedHoldIndices.map((holdIdx) => { const hold = holds[holdIdx]!; ... })`:
   - Gunakan `const { cx, cy, rx, ry } = getHoldSvgMetrics(hold, vw, vh);`
   - Hapus `onClick` + `e.stopPropagation()` dari `<g>` dan hapus `<ellipse rx={Math.max(rx * 1.45, 24)} ... fill="transparent" />`!
   - Tambahkan `const canDragHold = draggableHoldId === hold.id && Boolean(onHoldMove);`
   - Bila `canDragHold`, pasang `onPointerDown` di `<g>` untuk memulai `draggingItemRef.current = { kind: 'hold', holdId: hold.id, pointerId: e.pointerId, startClient: { x: e.clientX, y: e.clientY }, startCoords: { x: hold.x, y: hold.y }, lastCoords: { x: hold.x, y: hold.y }, moved: false }` + `wrapRef.current?.setPointerCapture?.(e.pointerId)`, set `style={{ cursor: 'grab', touchAction: 'none' }}`, dan render ring putih tipis (`rx={rx + 5} ry={ry + 5} stroke="#ffffff" strokeWidth={3}`) + area grab transparan secukupnya (`rx={Math.max(rx + 8, 18)} ry={Math.max(ry + 8, 18)} fill="transparent"`) **hanya** saat `canDragHold === true`.
4. Pada loop `orderedStagedIndices.map((idx) => { const hold = stagedHolds[idx]!; ... })`:
   - Gunakan `const { cx, cy, rx, ry } = getHoldSvgMetrics(hold, vw, vh);`
   - Hapus `onClick` + `e.stopPropagation()` dari `<g>` dan hapus `<ellipse rx={Math.max(rx * 1.4, 22)} ... fill="transparent" />`!
   - `const isSelectedStaged = activeStagedIndex === idx;`
   - `const isActiveStaged = !hold.rejected && isSelectedStaged;`
   - `const canDragStaged = isActiveStaged && Boolean(onActiveStagedMove);`
   - Saat `canDragStaged`, pasang `onPointerDown` yang mengisi `draggingItemRef.current = { kind: 'staged', index: idx, ..., lastCoords: { x: hold.x, y: hold.y }, moved: false }` dan render area grab transparan `rx={Math.max(rx + 8, 18)} ry={Math.max(ry + 8, 18)} fill="transparent"` **hanya** saat `canDragStaged === true`.
   - Bila `isSelectedStaged` (termasuk bila draft sedang `rejected` dan dipilih di mode `Edit`), render ring seleksi putih `rx={rx + 5} ry={ry + 5} stroke="#ffffff" strokeWidth={3}`.

**Step 5: Verify build & tests**

Run:
```bash
cd /data/home/kmpanjat && npm --prefix web run build && npm test
```
Expected: Vite + TypeScript build bersih tanpa error; `Test Files 12 passed (12)`, `Tests 79 passed (79)`.

**Step 6: Commit**

Tulis pesan commit ke `$TMPDIR/kmpanjat-commit-msg.txt` (`feat(canvas): sort holds by area, add smart hit-testing, and support dragging saved holds`), tunggu `verified: true`, lalu jalankan di turn berikutnya:
```bash
cd /data/home/kmpanjat && git add web/src/components/WallCanvas.tsx && git commit -F "$TMPDIR/kmpanjat-commit-msg.txt" && git status --short
```

---

### Task 6: `AdminPage.tsx` — 3 Mode Kalibrasi (`+ Tambah`, `Edit`, `Tolak Cepat`/`Toggle Dilepas`), Edit Draft Penuh & Hapus Hold Satuan

**Objective:** Ubah toolbar & inspector kalibrasi hold di `web/src/pages/AdminPage.tsx` agar admin bisa menambah hold menembus volume besar, mengedit (pilih/geser/resize/tolak) draft auto-deteksi maupun hold tersimpan, serta menghapus hold tersimpan satuan dengan konfirmasi.

**Files:**
- Modify: `web/src/pages/AdminPage.tsx`

**Step 1: Update imports & state (SEMUA hooks wajib sebelum early return `if (!user || user.role !== 'admin')`)**

1. Import `scaleHoldSize` bersama fungsi lain dari `'../lib/stagedHolds.ts'`.
2. Ubah tipe `toolMode`:
   ```ts
   const [toolMode, setToolMode] = useState<'add' | 'edit' | 'reject' | 'toggle'>('add');
   ```
3. Tambahkan state (sebelum early return baris ~136):
   ```ts
   const [confirmDeleteHoldId, setConfirmDeleteHoldId] = useState<number | null>(null);
   const [deletingHold, setDeletingHold] = useState(false);
   ```
4. Ubah `activeStagedDraft` menjadi `selectedStagedDraft`:
   ```ts
   const selectedStagedDraft =
     activeStagedIndex != null ? (stagedHolds[activeStagedIndex] ?? null) : null;
   const liveAddRadius =
     selectedStagedDraft && !selectedStagedDraft.rejected
       ? selectedStagedDraft.radius
       : defaultRadius;
   ```
5. Tambahkan `useEffect` (SEBELUM early return!) untuk sinkronisasi otomatis mode chip ke-3 saat `stagedHolds.length` berubah dari 0 ↔ >0:
   ```ts
   useEffect(() => {
     if (stagedHolds.length === 0 && toolMode === 'reject') {
       setToolMode('edit');
     } else if (stagedHolds.length > 0 && toolMode === 'toggle') {
       setToolMode('reject');
     }
   }, [stagedHolds.length, toolMode]);

   useEffect(() => {
     setConfirmDeleteHoldId(null);
   }, [selectedHoldId, currentSnapshotId]);
   ```

**Step 2: Update handlers di `AdminPage.tsx`**

1. `handleCanvasBackgroundClick`:
   ```ts
   function handleCanvasBackgroundClick(coords: { x: number; y: number }) {
     if (!currentSnapshot || toolMode !== 'add') return;
     setErrorMsg(null);
     setSelectedHoldId(null);
     const nextIdx = stagedHolds.length;
     setStagedHolds((prev) => [...prev, { x: coords.x, y: coords.y, radius: defaultRadius }]);
     setActiveStagedIndex(nextIdx);
   }
   ```
2. `handleRadiusSliderChange`:
   ```ts
   function handleRadiusSliderChange(nextRadius: number) {
     if (toolMode === 'add') {
       setDefaultRadius(nextRadius);
     }
     if (activeStagedIndex == null || !selectedStagedDraft) return;
     setStagedHolds((prev) =>
       prev.map((h, i) => (i === activeStagedIndex ? { ...h, ...scaleHoldSize(h, nextRadius) } : h))
     );
   }
   ```
3. `handleStagedHoldClick`:
   ```ts
   function handleStagedHoldClick(index: number) {
     if (toolMode === 'reject') {
       const target = stagedHolds[index];
       setStagedHolds((prev) => toggleRejected(prev, index));
       if (target && !target.rejected && activeStagedIndex === index) {
         setActiveStagedIndex(null);
       }
       return;
     }
     if (toolMode === 'edit') {
       setSelectedHoldId(null);
       setActiveStagedIndex(index);
     }
   }
   ```
4. `handleAutoDetectHolds`: setelah `res.candidates.length > 0`, set `setToolMode('edit')` (agar tap lingkaran biru langsung memilih draft untuk geser/resize/tolak) dan update pesan status:
   ```ts
   setToolMode('edit');
   ...
   setStatusMsg(
     `Auto-deteksi menemukan ${res.candidates.length} kandidat hold${skipNote}. Mode Edit aktif: tap lingkaran untuk geser/ubah ukuran/tolak, pakai "Tolak Cepat" untuk 1-tap tolak, atau "+ Tambah" untuk tambah hold manual di area volume.`
   );
   ```
   (Jika `res.candidates.length === 0`, tetap biarkan mode seperti sebelumnya atau `'add'`.)
5. `handleHoldClick`:
   ```ts
   async function handleHoldClick(holdId: number) {
     setActiveStagedIndex(null);
     setSelectedHoldId(holdId);
     if (toolMode === 'toggle') {
       const target = snapshotHolds.find((h) => h.id === holdId);
       if (!target) return;
       const nextStatus = target.status === 'active' ? 'removed' : 'active';
       try {
         const res = await api.patchHold(holdId, { status: nextStatus });
         setSnapshotHolds((prev) => prev.map((h) => (h.id === holdId ? res.hold : h)));
         await onWallUpdated();
       } catch (err) {
         setErrorMsg(err instanceof ApiError ? err.message : 'Gagal ubah status hold');
       }
     }
   }
   ```
6. Tambah handler drag hold tersimpan (`handleSavedHoldMove` & `handleSavedHoldMoveEnd`) dan hapus satuan (`handleDeleteSelectedHold`):
   ```ts
   function handleSavedHoldMove(holdId: number, coords: { x: number; y: number }) {
     setSnapshotHolds((prev) =>
       prev.map((h) => (h.id === holdId ? { ...h, x: coords.x, y: coords.y } : h))
     );
   }

   async function handleSavedHoldMoveEnd(holdId: number, coords: { x: number; y: number }) {
     setErrorMsg(null);
     try {
       const res = await api.patchHold(holdId, { x: coords.x, y: coords.y });
       setSnapshotHolds((prev) => prev.map((h) => (h.id === holdId ? res.hold : h)));
       await onWallUpdated();
     } catch (err) {
       setErrorMsg(err instanceof ApiError ? err.message : 'Gagal menyimpan posisi hold');
       if (currentSnapshotId) {
         try {
           const fresh = await api.getSnapshotHolds(currentSnapshotId);
           setSnapshotHolds(fresh.holds);
         } catch {
           // keep existing errorMsg
         }
       }
     }
   }

   async function handleDeleteSelectedHold() {
     if (!selectedHold || deletingHold) return;
     setErrorMsg(null);
     setStatusMsg(null);
     setDeletingHold(true);
     try {
       await api.deleteHold(selectedHold.id);
       setSnapshotHolds((prev) => prev.filter((h) => h.id !== selectedHold.id));
       setSelectedHoldId(null);
       setConfirmDeleteHoldId(null);
       await onWallUpdated();
       setStatusMsg(`Hold #${selectedHold.id} dihapus.`);
     } catch (err) {
       setConfirmDeleteHoldId(null);
       setErrorMsg(err instanceof ApiError ? err.message : 'Gagal menghapus hold');
     } finally {
       setDeletingHold(false);
     }
   }
   ```

**Step 3: Update JSX toolbar mode, `WallCanvas` props, dan Inspector Cards**

1. **Toolbar 3 mode chip:**
   ```tsx
   <button
     type="button"
     className={`chip ${toolMode === 'add' ? 'active' : ''}`}
     onClick={() => {
       setToolMode('add');
       setSelectedHoldId(null);
     }}
   >
     + Tambah
   </button>
   <button
     type="button"
     className={`chip ${toolMode === 'edit' ? 'active' : ''}`}
     onClick={() => setToolMode('edit')}
   >
     Edit
   </button>
   {stagedHolds.length > 0 ? (
     <button
       type="button"
       className={`chip ${toolMode === 'reject' ? 'active' : ''}`}
       onClick={() => {
         setToolMode('reject');
         setSelectedHoldId(null);
       }}
     >
       Tolak Cepat
     </button>
   ) : (
     <button
       type="button"
       className={`chip ${toolMode === 'toggle' ? 'active' : ''}`}
       onClick={() => {
         setToolMode('toggle');
         setActiveStagedIndex(null);
       }}
     >
       Toggle Dilepas
     </button>
   )}
   ```
   (Tombol `Auto-Deteksi Hold` dan `Reset Hold` tetap ada di sebelahnya.)

2. **`WallCanvas` props di `AdminPage.tsx`:**
   ```tsx
   <WallCanvas
     imageUrl={currentSnapshot.image_url}
     width={currentSnapshot.width}
     height={currentSnapshot.height}
     holds={snapshotHolds}
     stagedHolds={stagedHolds}
     activeStagedIndex={toolMode === 'add' || toolMode === 'edit' ? activeStagedIndex : null}
     onActiveStagedMove={
       toolMode === 'add' || toolMode === 'edit' ? handleActiveStagedMove : undefined
     }
     draggableHoldId={toolMode === 'edit' ? selectedHoldId : null}
     onHoldMove={toolMode === 'edit' ? handleSavedHoldMove : undefined}
     onHoldMoveEnd={toolMode === 'edit' ? handleSavedHoldMoveEnd : undefined}
     includeRejectedStagedClicks={toolMode === 'edit' || toolMode === 'reject'}
     highlightHoldId={selectedHoldId}
     onBackgroundClick={toolMode === 'add' ? handleCanvasBackgroundClick : undefined}
     onHoldClick={toolMode === 'edit' || toolMode === 'toggle' ? handleHoldClick : undefined}
     onStagedHoldClick={
       toolMode === 'edit' || toolMode === 'reject' ? handleStagedHoldClick : undefined
     }
     onSwipePanel={...}
   />
   ```
   Perhatikan mengapa ini menyelesaikan masalah poin kuning di bawah volume merah:
   - Saat `toolMode === 'add'`, `onHoldClick` dan `onStagedHoldClick` adalah `undefined` → tap di mana saja di atas/dalam volume merah langsung menaruh draft putih baru lewat `onBackgroundClick`!
   - Saat `toolMode === 'edit'`, `pickHoldAtPoint` memilih hold/draft terkecil di bawah jari → tap poin kuning langsung memilih poin kuning, dan tap draft biru auto-deteksi mana saja langsung memilihnya untuk di-drag & resize!
   - Saat `toolMode === 'reject'`, 1-tap langsung tolak/pulihkan draft!

3. **Inspector panel (`admin-holds-inspector`):**
   - Jika `toolMode === 'add' && !selectedStagedDraft`: tampilkan slider `Radius Hold Default: ${defaultRadius.toFixed(3)}` (`min={0.01} max={0.14} step={0.002}`).
   - Jika `selectedStagedDraft && activeStagedIndex != null && (toolMode === 'add' || toolMode === 'edit')`: tampilkan card inspector draft terpilih:
     - Judul: `Draft #${activeStagedIndex + 1}` + `(Ditolak)` bila `selectedStagedDraft.rejected`.
     - Tombol: `Tolak Draft` (`btn-danger`) / `Pulihkan Draft` (`btn-primary`) yang memanggil `setStagedHolds((prev) => toggleRejected(prev, activeStagedIndex))`, plus tombol `Tutup` (`setActiveStagedIndex(null)`).
     - Bila `!selectedStagedDraft.rejected`: hint `Drag lingkaran putih di foto untuk geser posisi.` + slider `Ukuran Draft (${selectedStagedDraft.radius.toFixed(3)})` (`min={0.01} max={0.14} step={0.002}`, `value={selectedStagedDraft.radius}`, `onChange={(e) => handleRadiusSliderChange(Number(e.target.value))}`).
   - Banner `stagedHolds.length > 0` (`warn-box`): perbarui teks petunjuk agar sesuai mode aktif (`toolMode === 'add'`: tap foto di mana saja untuk tambah hold baru; `toolMode === 'edit'`: tap lingkaran untuk pilih, drag putih untuk geser & ubah ukuran; `toolMode === 'reject'`: 1-tap lingkaran untuk tolak/pulihkan).
   - Card `selectedHold`:
     - Perbarui range slider menjadi `min={0.01} max={0.14} step={0.002}` dan pakai `scaleHoldSize(selectedHold, pendingRadius)` di `onPointerUp` & `onKeyUp`.
     - Tambah hint `Drag lingkaran putih di foto untuk geser posisi.` saat `toolMode === 'edit'`.
     - Tambah tombol `Hapus` (dengan konfirmasi inline 2 langkah: saat `confirmDeleteHoldId === selectedHold.id`, tampilkan `Ya, Hapus` + `Batal`, memanggil `handleDeleteSelectedHold()`).

**Step 4: Verify full build & unit tests**

Run:
```bash
cd /data/home/kmpanjat && npm run build && npm test
```
Expected: Backend `tsc` + Frontend `vite build` bersih tanpa error; `Test Files 12 passed (12)`, `Tests 79 passed (79)`.

**Step 5: Commit**

Tulis pesan commit ke `$TMPDIR/kmpanjat-commit-msg.txt` (`feat(admin): add 3-mode hold calibration, draft editing, saved-hold drag, and single delete`), tunggu `verified: true`, lalu jalankan di turn berikutnya:
```bash
cd /data/home/kmpanjat && git add web/src/pages/AdminPage.tsx && git commit -F "$TMPDIR/kmpanjat-commit-msg.txt" && git status --short
```

---

### Task 7: Isolated Runtime & Mobile Viewport Verification + Review Brief

**Objective:** Verifikasi end-to-end di browser nyata (mobile `375×812`) menggunakan salinan DB scratch di `$TMPDIR` tanpa menyentuh live DB, cek status proses live, dan tulis review brief untuk reviewer.

**Files:**
- Create: `.hermes/plans/review-brief-overlapping-holds-admin-edit.md`

**Step 1: Catat sha256 live DB sebelum verifikasi**

Run:
```bash
sha256sum /data/home/kmpanjat/data/kmpanjat.db
```

**Step 2: Jalankan verifikasi browser terisolasi (`375×812`) di `$TMPDIR`**

Gunakan `browser_exec` (spawn scratch server `node /data/home/kmpanjat/dist/server.js` via `subprocess.Popen` di dalam `try / finally`, memakai `sqlite3.connect('/data/home/kmpanjat/data/kmpanjat.db').backup(...)` + salinan `data/uploads` ke `$TMPDIR/kmp-overlap-verify/data`, env `PORT=3498`, `HOST=127.0.0.1`, `DATA_DIR=$TMPDIR/kmp-overlap-verify/data`, `DB_PATH=$TMPDIR/kmp-overlap-verify/data/kmpanjat.db`, `UPLOAD_DIR=$TMPDIR/kmp-overlap-verify/data/uploads`, registrasi user scratch & promosikan `role='admin'` di DB scratch, lalu bersihkan dengan `shutil.rmtree` di `finally`):
1. Login sebagai admin scratch di `http://127.0.0.1:3498/w/xwasi/admin`, set viewport `375×812`.
2. Tambah 1 hold volume besar (`x=0.5, y=0.5, radius=0.08, rx=0.14, ry=0.14`) via API ke snapshot aktif scratch (atau snapshot baru), reload halaman Admin.
3. Di mode `+ Tambah`: scroll canvas ke atas (`scrollIntoView({block:'start'})`), klik koordinat `(0.5, 0.58)` tepat di dalam volume besar → verifikasi `stagedHolds` bertambah 1 draft baru (tidak terblokir volume besar!).
4. Pindah ke mode `Edit`:
   - Klik draft kecil di `(0.5, 0.58)` → verifikasi inspector menampilkan `Draft #1` + slider ukuran + tombol `Tolak Draft`!
   - Klik tombol `Simpan Hold Baru (1)` → hold kecil tersimpan.
   - Klik hold kecil di `(0.5, 0.58)` → verifikasi inspector menampilkan hold kecil (bukan volume besar!).
   - Klik `Hapus` → `Ya, Hapus` → verifikasi hold kecil terhapus dari katalog.
5. Tambah ulang hold kecil `(0.5, 0.58, radius=0.012)` via API, buka `/w/xwasi/create` (`Buat`):
   - Scroll canvas ke atas, tap di `(0.5, 0.58)` (di dalam area volume besar) → verifikasi yang terpilih adalah hold kecil, lalu tap di `(0.5, 0.45)` (badan volume jauh dari hold kecil) → verifikasi volume besar ikut terpilih (total 2 hold terpilih).
6. Cek `document.documentElement.scrollWidth === document.documentElement.clientWidth` di Admin & Buat (`375×812`) serta `0` console error / uncaught pageerror.

**Step 3: Verifikasi live DB tidak berubah & cek state live server**

Run:
```bash
sha256sum /data/home/kmpanjat/data/kmpanjat.db
ps aux | grep '[k]mpanjat' || true
curl -s http://127.0.0.1:3456/ | grep -o 'assets/index-[^"]*' || true
```
- Pastikan hash live DB identik sebelum & sesudah.
- **Jangan restart proses live `:3456`** — catat di review brief apakah live server masih memakai proses backend lama sementara `public/` sudah ter-build ulang (`DELETE /api/holds/:holdId` dan `holdDetector.ts` baru butuh restart backend setelah review disetujui).

**Step 4: Tulis review brief**

Simpan `.hermes/plans/review-brief-overlapping-holds-admin-edit.md` berisi:
- Hasil per item Acceptance Checklist dengan angka observasi nyata.
- Daftar commit hash per task.
- Deviasi / keputusan yang perlu ditinjau reviewer.
- Yang belum diuji (mis. touch pinch nyata di perangkat fisik Android, live auto-detect call ke Gemini).
- Perintah re-verify read-only.

Commit review brief:
Tulis pesan commit ke `$TMPDIR/kmpanjat-commit-msg.txt` (`docs(plan): add review brief for overlapping holds and admin edit`), tunggu `verified: true`, lalu jalankan di turn berikutnya:
```bash
cd /data/home/kmpanjat && git add .hermes/plans/review-brief-overlapping-holds-admin-edit.md && git commit -F "$TMPDIR/kmpanjat-commit-msg.txt" && git status --short
```

---

## Acceptance Checklist

1. `cd /data/home/kmpanjat && npm test` → semua test lulus (`12 passed`, `79 passed`).
2. `cd /data/home/kmpanjat && npm run build` → `tsc` + `vite build` lulus exit code `0`.
3. `grep -n "rx \* 1\.4" /data/home/kmpanjat/web/src/components/WallCanvas.tsx` → kosong (hit-box bloat `1.4x`/`1.45x` hilang).
4. `holdDetector.ts` mempertahankan hold kecil yang berada di area volume besar (`areaRatio < 0.35`) dan tetap membuang duplikat berukuran mirip.
5. `DELETE /api/holds/:holdId` menghapus hold tak terpakai (`200`), menolak non-admin (`403`), menolak hold yang direferensikan `problem_holds` / `attempts.fell_hold_id` (`409`).
6. Verifikasi browser terisolasi (`375×812`) membuktikan:
   - Mode `+ Tambah` bisa menaruh hold baru di dalam area volume besar.
   - Mode `Edit` bisa memilih draft auto-deteksi/manual untuk geser/resize/tolak, serta memilih & menghapus hold tersimpan.
   - Tab `Buat` memilih hold kecil saat ditap di dalam volume besar, dan memilih volume saat ditap di luar hold kecil.
   - `scrollWidth === clientWidth` dan `0` runtime/console error.
7. Live DB `/data/home/kmpanjat/data/kmpanjat.db` sha256 tidak berubah; `git status --short` bersih di branch `main`.
8. Handoff ke reviewer dengan status **"verified per-task, not reviewed"**.
