# Review Brief — Edit Problem (jalur in-place)

Tanggal: 2026-12-09 · Branch: `main` · Plan: `.hermes/plans/2026-12-09_065517-edit-problem.md`

Status: **verified per-task, not reviewed**. Semua item acceptance di bawah diverifikasi dengan tool nyata (vitest, `npm run build`, browser 375x812 pada salinan DB scratch). Belum ada review independen atas `git diff`.

## Commit

| SHA | Isi |
|---|---|
| `18883df` | docs(plan): add edit-problem feature plan |
| `ab41204` | feat(api): edit holds/mode sampai send/flash pertama + `holds_locked` |
| `9c7c887` | refactor(web): helper `problemDraft.ts` + unit test + refactor create page |
| `1f067ed` | feat(web): tipe `holds_locked` + payload `patchProblem` |
| `1729aaf` | feat(web): `ProblemEditPage` + route + tombol Edit Jalur |

## Hasil Acceptance Checklist (angka aktual)

| Item | Hasil |
|---|---|
| `npm test` | **13 file, 89/89 passed, 0 failed** (6.3s) |
| `npm run build` (`build:backend && build:web`) | exit `0`; `tsc -p tsconfig.json` dan `tsc -b && vite build` bersih, 105 modul, bundle `index-HEWrJSn2.js` 392.23 kB |
| PATCH non-setter/non-admin | `403` — test "only the setter or an admin may edit" (lulus) |
| PATCH `holds`/`mode` setelah `send`/`flash` | `409` "Hold dan mode jalur terkunci…" — dicek dua lapis: pre-check + re-check di dalam `BEGIN IMMEDIATE`. Di uji runtime manual: flash → `409`. |
| PATCH metadata setelah `send`/`flash` | `200`, nama berubah (`VERIFY EDIT LOCKED`), holds tetap 3 |
| PATCH `holds`/`mode` saat baru ada `try` | lulus; `fell_hold_id` orphan di-set `NULL` hanya untuk hold yang dihapus (test Task 1) |
| `snapshot_id` saat Start pindah panel | diperbarui (test Task 1, `targetSnapshotId` dari `validateProblemHolds`) |
| `GET /api/problems/:id` → `holds_locked` | `false` sebelum, `true` setelah flash (diverifikasi via API pada server scratch) |
| Browser 375x812, tombol `Edit Jalur` untuk setter | tampil, href berakhir `/edit` |
| Browser: edit unlocked (nama `VERIFY EDIT UNLOCKED 2` + tap hold 484) | tersimpan: 3 hold, `S:2 T:1`; redirect ke `/w/xwasi/p/8` |
| Browser: edit locked setelah `flash` | banner "Hold & mode terkunci" ✓, link `Remix Jalur Ini` (`?remix=8`) ✓, brush bar tidak dirender ✓, simpan metadata `200` ✓ |
| Overflow & console | `scrollWidth 375 == clientWidth 375` di ketiga halaman; `console.error`/`pageerror`/`unhandledrejection` = **0** |
| `sha256sum data/kmpanjat.db` | identik sebelum & sesudah: `25a60aea…3bb289` — verifikasi memakai `sqlite3.backup()` ke `$TMPDIR/kmpanjat-edit-verify`, lalu dihapus |
| `git status --short` | bersih setelah tiap commit task |

## Deviasi yang butuh keputusan reviewer

1. **`tests/problems.test.ts` menambah mount `createProblemAttemptsRoutes`** (`app.route('/api/problems', …)`). Plan tidak menyebut ini; tanpa mount, test lock (`send`/`flash`) mengembalikan 404. Hanya perubahan harness test, bukan produksi.
2. **`PanelSwitcher` di cabang locked butuh `renderLabel`.** Kode plan (baris 1348–1353) memanggil `PanelSwitcher` tanpa `renderLabel`, padahal prop itu wajib di `PanelSwitcherProps` → TS error. Ditambahkan `renderLabel={(snap) => snap.panel_label}`.
3. **Tombol `Aktifkan Lagi` dipindah** dari baris aksi semua-user ke baris manajemen `canManage` (sesuai instruksi Task 4 Step 3, tapi mengubah posisi tombol yang sudah ada). Perilaku: satu tombol `Arsipkan`/`Aktifkan Lagi` yang sama, `disabled` saat proses arsip.
4. Prosa plan Task 1 sempat menyebut "return 400" untuk kasus terkunci, sedangkan bagian implementasi + acceptance checklist menyebut `409`. Implementasi & test memakai **409**.

## Belum diuji / batasan

- **Backend live `:3456` belum di-restart.** `npm run build` memperbarui `dist/` dan `public/`; server live masih proses lama, jadi `PATCH` dengan `holds`/`mode` **belum aktif di produksi** sampai restart. Frontend live sudah menyajikan bundle baru (`assets/index-HEWrJSn2.js` dari `:3456`) → kondisi *mixed state*: UI edit sudah ada, tapi backend lama akan mengabaikan `mode`/`holds` (dan bisa membuang `step_order` diam-diam). **Restart diperlukan sebelum dipakai user.**
- Tidak diuji di browser: alur admin (bukan setter), tampilan 403 untuk non-setter, edit pada jalur `archived`, pindah Start antar panel lewat UI (hanya lewat integration test), dan gesture swipe panel di device fisik.
- Uji browser memakai 1 snapshot panel efisien (snapshot 4); `PanelSwitcher` locked dengan >1 snapshot belum dieksekusi runtime.
- Klaim visual: hanya cek struktur DOM + overflow horizontal; tidak ada penilaian estetika.

## Re-verify read-only

```bash
cd /data/home/kmpanjat
npx vitest run tests/problems.test.ts tests/problem-draft.test.ts   # 19 test
npm test                                                            # 13 file / 89 test
git log --oneline -5
sha256sum data/kmpanjat.db                                          # harus 25a60aea…3bb289
curl -s http://127.0.0.1:3456/ | grep -o 'assets/index-[^"]*'       # bundle live
```
