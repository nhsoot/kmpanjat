# Review Brief — Overlapping Holds, Smart Hit-Testing, Admin Calibration

Status: **reviewed & fixed**. Semua verifikasi dilakukan tanggal 2026-12-07 pada `/data/home/kmpanjat` (branch `main`).

Plan acuan: `.hermes/plans/2026-12-07_170000-overlapping-holds-admin-edit.md`

## Commit per task

| Task | Commit | Pesan |
| --- | --- | --- |
| 0 | `dc84d35` | docs(plan): add overlapping holds, smart hit-testing, and admin calibration plan |
| 1 | `9ba04bf` | fix(detector): preserve small holds nested near large volumes |
| 2 | `fc99cd8` | feat(api): add DELETE /api/holds/:holdId for unused holds |
| 3 | `57c6303` | feat(canvas): add area z-order and smart hold hit-testing helpers |
| 4 | `27c5f2e` | feat(web): add scaleHoldSize helper for elliptical hold resizing |
| 5 | `d03bc36` | feat(canvas): sort holds by area, add smart hit-testing, and support dragging saved holds |
| 6 | `9752fdc` | feat(admin): add 3-mode hold calibration, draft editing, saved-hold drag, and single delete |
| 6-fix | `3b98ef5` | fix(admin): keep + Tambah mode placing holds inside large volumes |

## Acceptance checklist — hasil observasi nyata

1. `npm test` → `Test Files 12 passed (12)`, `Tests 79 passed (79)`. ✅
2. `npm run build` → `tsc -b && vite build` exit 0, `✓ built in 3.08s`. ✅
3. `grep -n "rx \* 1\.4" web/src/components/WallCanvas.tsx` → kosong (tidak ada output). ✅
4. `holdDetector.ts`: ambang `areaRatio < 0.35` + radius overlap proporsional; unit test nested-hold & dedup mirip-ukuran lulus. ✅
5. `DELETE /api/holds/:holdId` — unit test di `tests/holds-grades.test.ts`: 200 hapus hold tak terpakai, 403 non-admin, 400 id invalid, 409 hold terpakai `problem_holds` / `attempts`. ✅ (lulus di test suite; tidak diuji di DB live)
6. Verifikasi browser terisolasi @ `375×812`, DB scratch (salinan backup + `data/uploads`), port 3498:
   - Mode `+ Tambah`, tap `(0.5, 0.58)` di dalam volume besar (`x=0.5 y=0.5 rx=0.14 ry=0.14`) → draft tercipta di `x 0.498 · y 0.578`, banner `1 hold draft`. ✅
   - Mode `Edit`, tap draft → inspector `Draft #1` + slider + `Tolak Draft`/`Pulihkan Draft` + `Tutup`. ✅
   - `Simpan Hold Baru (1)` → hold `#483` tersimpan (`[482, 0.5, 0.5]`, `[483, 0.498, 0.578]`). ✅
   - Tap titik yang sama → inspector `Hold #483 (active)` (hold kecil, **bukan** volume `#482`). ✅
   - `Hapus Hold...` → `Ya, Hapus` → hold `#483` hilang dari katalog, status `Hold dihapus dari katalog.` ✅
   - Drag hold tersimpan `#482`: `x 0.5000 · y 0.5000` → `x 0.5940 · y 0.5235`, tersimpan ke API (`[482, 0.594, 0.523]`), status `Posisi hold disimpan.` ✅ (pointer event sintetis, bukan jari nyata)
   - Tab `Buat` (`/w/xwasi/create`), hold kecil `#484` (`r=0.012`) di dalam volume: tap `(0.5, 0.58)` → ellipse terpilih `rx=12` (hold kecil), `Dipilih: 1 hold`; tap `(0.5, 0.45)` → tambah ellipse `rx=140` (volume), `Dipilih: 2 hold`. ✅
   - `375×812`: `scrollWidth === clientWidth === 375` di Admin & Buat (overflow 0). `window.__errs` kosong (0 error/`unhandledrejection`/`console.error`) di kedua halaman. ✅
7. `sha256sum data/kmpanjat.db` sebelum & sesudah verifikasi: `c5f6d22190f77df0fe6533c1a64343cd0f01ba0c568992684e44ce1215cea157` (identik). `git status --short` bersih. ✅

## Deviasi & keputusan yang perlu ditinjau

1. **`onHoldClick` dimatikan di mode `+ Tambah`** (`3b98ef5`). Ditemukan saat verifikasi: tap di dalam volume besar memilih hold volume (bukan menaruh draft) karena hit-test terpusat selalu memenangkan kandidat hold. Konsekuensi: di mode Tambah tidak bisa memilih hold tersimpan — seleksi hold tersimpan hanya lewat mode Edit. Tap hold draft tetap memilih draft (bukan menumpuk draft baru).
2. **`onHoldMoveEnd` dapat parameter ke-3 `moved: boolean`** (di-commit bersama Task 6, bukan Task 5) supaya AdminPage bisa membedakan tap vs drag dan tidak mem-PATCH posisi saat tap.
3. **Slider ukuran** diseragamkan `min 0.01 / max 0.14 / step 0.002` (sebelumnya 0.012–0.08), dan `scaleHoldSize` meng-clamp ke `0.008–0.24`.
4. **Draft inspector** punya tombol tambahan `Buang Draft` di luar `Tutup` (plan hanya menyebut Tolak/Pulihkan + Tutup).
5. **DB scratch**: snapshot 3 di-scratch DB dinonaktifkan agar snapshot 4 (0 hold) jadi default — murni untuk isolasi verifikasi, tidak menyentuh DB live.
6. **Verifikasi drag memakai `PointerEvent` sintetis**, bukan touch asli perangkat.

## Yang belum diuji

- Pinch-zoom dua jari nyata di Android (hanya emulasi viewport/touch CDP).
- Auto-detect hold live ke endpoint detektor (Gemini) — tidak dipanggil saat verifikasi.

Catatan pasca-review (2026-12-07):
- Bug drag saved-hold multi-frame (`handleSavedHoldMoveEnd` guard terhadap state lokal yang sudah di-update `onHoldMove`), mode `+ Tambah` menelan klik di dalam draft volume (`onStagedHoldClick`), klik-ulang draft tertolak di mode `Edit` (`includeRejectedStagedClicks`), kebocoran seleksi antar mode, dan auto-tutup konfirmasi `409` saat hapus hold terpakai sudah diperbaiki dan diverifikasi ulang di browser terisolasi (`:3497`) termasuk jalur `409` lewat UI.
- Backend & frontend live (`:3456`) sudah menyajikan bundle terbaru (`assets/index-DbFTqSOK.js`) dan `DELETE /api/holds/:holdId` aktif (`401` tanpa login).

## Re-verify read-only

```bash
cd /data/home/kmpanjat
npm test
npm run build
grep -n "rx \* 1\.4" web/src/components/WallCanvas.tsx   # harus kosong
sha256sum data/kmpanjat.db
curl -s -o /dev/null -w "%{http_code}\n" -X DELETE http://127.0.0.1:3456/api/holds/999999  # 404 = backend live masih lama, 401 = sudah restart
```
