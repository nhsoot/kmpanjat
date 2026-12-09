# Review Brief — Edit Problem (jalur in-place)

Tanggal: 2026-12-09 · Branch: `main` · Plan: `.hermes/plans/2026-12-09_065517-edit-problem.md`

Status: **verified per-task, not reviewed**. Semua item acceptance di bawah (termasuk perbaikan review T1–T8) diverifikasi dengan tool nyata (vitest, `npm run build`, browser 375x812 pada salinan DB scratch). Belum ada review independen atas `git diff` pasca T1–T8.

## Commit

### Fitur Awal (T1–T4 awal)
| SHA | Isi |
|---|---|
| `18883df` | docs(plan): add edit-problem feature plan |
| `ab41204` | feat(api): edit holds/mode sampai send/flash pertama + `holds_locked` |
| `9c7c887` | refactor(web): helper `problemDraft.ts` + unit test + refactor create page |
| `1f067ed` | feat(web): tipe `holds_locked` + payload `patchProblem` |
| `1729aaf` | feat(web): `ProblemEditPage` + route + tombol Edit Jalur |
| `f4bfe98` | docs(plan): add review brief for edit-problem feature |
| `f0c9c16` | docs(plan): record live restart in edit-problem review brief |
| `310c2eb` | docs(plan): append review fix tasks T1-T8 for edit-problem |

### Perbaikan Review (T1–T8)
| Task | SHA | Isi |
|---|---|---|
| T1 | `2fc3b54` | fix(web): guard ProblemEditPage hold hydration until wallData loads |
| T2 | `7bd1c8b` | fix(api): parse PATCH body before reading problem row to prevent lost updates |
| T3 | `bfaf686` | fix(web): preserve current grade fallback option and guard empty select value |
| T4 | `f2ae7f9` | fix(web): ignore no-op mode switch clicks in ProblemEditPage |
| T5 | `6c140fe` | fix(web): reset ProblemEditPage editor state when problemId changes |
| T6 | `9b856d7` | fix(db): configure PRAGMA busy_timeout=5000 for file-backed SQLite |
| T7 | `7dfdb9c` | fix(web): disable Aktifkan Lagi button while archive toggle is in flight |
| T8 | `b0c99b4` | fix(test): cover inactive/removed holds, addon-to-normal, and send lock on PATCH |

## Hasil Acceptance Checklist (angka aktual pasca T1–T8)

| Item | Hasil |
|---|---|
| `npm test` | **13 file, 93/93 passed, 0 failed** (6.90s): `tests/problems.test.ts` (17), `tests/db.test.ts` (5), `tests/problem-draft.test.ts` (5), dst. |
| `npm run build` (`build:backend && build:web`) | exit `0`; `tsc -p tsconfig.json` dan `tsc -b && vite build` bersih, 105 modul, bundle `public/assets/index-CDctrT9e.js` 392.43 kB, `index-CAYN92so.css` 43.33 kB |
| T1 (`ProblemEditPage` saat `/api/walls/xwasi` 500) | Simulasi 500 di browser (`375x812`): `wall500Calls: 1`, `mutCount: 0` (tidak ada infinite loop), banner `droppedHoldCount` tidak tampil, 0 error console/page |
| T2 (concurrent `PATCH`) | Test `Promise.all` `{ name }` + `{ description }` lulus tanpa lost update; `txExisting` juga dibaca ulang di dalam `BEGIN IMMEDIATE` |
| T3–T5 (`Grade` fallback, no-op mode click, reset `problemId`) | Saat `wallData` 500, `<select>` Grade menampilkan 1 `<option>` fallback (`Enak`, value `3`); klik chip mode `Normal` saat aktif tidak memicu `• diubah`; `problemId` effect me-reset state editor |
| T6 (`PRAGMA busy_timeout`) | `tests/db.test.ts` memverifikasi `PRAGMA busy_timeout` = `5000` untuk DB file-backed |
| T7 (`Aktifkan Lagi` `disabled` saat flight) | `setArchiving(true/false)` dipindah ke `toggleArchive()` dengan guard `if (!problem \|\| archiving) return;` |
| T8 (edge case backend + browser terisolasi) | Hold `removed` → `400`, hold snapshot non-aktif → `400`, `addon → normal` tanpa `holds` → `200` + `step_order = null`, lock via `send` oleh setter → `holds_locked = true` & `PATCH holds` → `409`; browser unlocked & locked edit + simpan metadata lulus |
| Overflow & console (`375x812`) | `scrollWidth 375 == clientWidth 375` di view & edit (simulasi 500, unlocked, locked); `console.error` / `pageerror` / `unhandledrejection` = **0** |
| `sha256sum data/kmpanjat.db` | identik sebelum & sesudah verifikasi terisolasi: `4b46d172205749b085922b38972b4585403319bb4b8f14ac1e9459c9a776412c` (memakai `sqlite3.backup()` ke `$TMPDIR`, port scratch `3498`, dibersihkan di `finally`) |

## Deviasi yang butuh keputusan reviewer

1. **`tests/problems.test.ts` menambah mount `createProblemAttemptsRoutes`** (`app.route('/api/problems', …)`). Plan tidak menyebut ini; tanpa mount, test lock (`send`/`flash`) mengembalikan 404. Hanya perubahan harness test, bukan produksi.
2. **`PanelSwitcher` di cabang locked butuh `renderLabel`.** Kode plan awal memanggil `PanelSwitcher` tanpa `renderLabel`, padahal prop itu wajib di `PanelSwitcherProps` → TS error. Ditambahkan `renderLabel={(snap) => snap.panel_label}`.
3. **Tombol `Aktifkan Lagi` dipindah** dari baris aksi semua-user ke baris manajemen `canManage` (sesuai instruksi Task 4 Step 3, mengubah posisi tombol yang sudah ada). Perilaku: satu tombol `Arsipkan`/`Aktifkan Lagi` yang sama, `disabled` saat `archiving`.
4. Prosa plan Task 1 awal sempat menyebut "return 400" untuk kasus terkunci, sedangkan bagian implementasi + acceptance checklist menyebut `409`. Implementasi & test memakai **409**.

## Status Live Server & Batasan

- **Live server `:3456` dalam kondisi mixed state (belum di-restart pasca T1–T8):** `npm run build` sudah memperbarui frontend statis di `public/` (termasuk `public/assets/index-CDctrT9e.js`), sedangkan proses Node backend di `:3456` masih menjalankan kode sebelum T2 & T6. **Server live sengaja belum di-restart** saat eksekusi T1–T8; lakukan `sudo hermes-vps-ctl restart-kmpanjat` setelah review selesai agar backend & frontend live sinkron.
- Belum diuji di browser: alur admin (bukan setter), tampilan 403 untuk non-setter, edit pada jalur `archived`, pindah Start antar panel lewat UI, perpindahan navigasi `problemId` A → B di SPA tanpa reload, serta klik tombol `Aktifkan Lagi` dengan throttling network.

## Re-verify read-only

```bash
cd /data/home/kmpanjat
npx vitest run tests/problems.test.ts tests/db.test.ts tests/problem-draft.test.ts   # 27 test
npm test                                                                              # 13 file / 93 test
git log --oneline -12
sha256sum data/kmpanjat.db                                                            # 4b46d172205749b085922b38972b4585403319bb4b8f14ac1e9459c9a776412c
```
