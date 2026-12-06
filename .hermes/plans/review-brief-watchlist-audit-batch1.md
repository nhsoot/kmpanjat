# Review Brief — Watchlist, Label Hold, Audit Batch 1

Tanggal: 2026-12-06
Plan: `.hermes/plans/2026-12-06_141500-watchlist-audit-batch1-hold-labels.md`
Status: **verified per-task, not reviewed**
Eksekutor: `/model river` (deepseek-v4.1-flash via 9rt)

## Commit per task

- `feat(api): add problem watchlist table/routes and my_status filters` (Task 1)
- `feat(web): add watchlist api types and localize hold labels to Start/Tangan/Kaki/Top` (Task 2)
- `feat(web): persist browse filters in URL, debounce search, add watchlist and my_status UI` (Task 3)
- `feat(web): add detail watchlist toggle, archive confirmation, try cancel, and 404 back link` (Task 4)
- `fix(web): gate desktop wheel zoom with Ctrl, add modal Esc, logout confirm, focus-visible, and touch targets` (Task 5)
- Task 0 (commit plan) sudah ada sebelum sesi ini; commit brief ini menutup Task 6.

## Aktivasi produksi (`:3456`)

Di-restart setelah review disetujui (kill PID 31896 → launcher `while true` respawn ~3 dtk):

- PID baru `14002`; log `kmpanjat listening on http://127.0.0.1:3456`; `GET /api/walls/xwasi` → 200.
- `POST /api/problems/5/watchlist` tanpa sesi → **401** (sebelum restart: 404, route belum ada di proses lama).
- `GET /api/walls/xwasi/problems?watchlist=1` → 200 `{"problems":[]}`.
- Skema live terisi: `problem_watchlist` + indeks `idx_watchlist_user`; baris 1 wall / 5 problems / 11 attempts / 1 user / 0 watchlist — data lama utuh.
- Bundle yang disajikan = `assets/index-D6MzgCGW.js` (sama dengan hasil build Task 5).
- Guest di live: klik bookmark kartu → modal `Masuk Pemanjat`, `aria-pressed` tetap `false`, tanpa error JS. Guest buka `?watchlist=1` → `0 jalur` + "Masuk untuk melihat watchlist jalur kamu." + tombol Masuk.

## Acceptance Checklist — hasil observasi nyata

### 1. Build
`npm run build` → sukses, 103 modules transformed, `public/assets/index-D6MzgCGW.js` 372.90 kB (gzip 114.87 kB), CSS 21.69 kB. Tidak ada error TypeScript.

### 2. Test
`npm test` → **68 passed (68)**, 12 test file di `tests/` (`ls tests | wc -l` = 12), durasi ±4.4 s.

### 3. Grep label lama
`grep -rnE ">\s*(Hand|Foot)\s*<|label:\s*'(Hand|Foot)'" web/src/` → **0 match**.

### 4. Verifikasi terisolasi (Chromium via browser_exec)

Runtime: salinan DB via `sqlite3` backup API ke `/data/home/hermes/cache/scratch/kmpanjat-qa/kmpanjat.db`, `UPLOAD_DIR` salinan scratch (780K), server `node dist/server.js` di `127.0.0.1:3459`, akun uji `qatester` didaftarkan lewat API di DB scratch. Setelah uji: proses di-kill, port 3459 mati (`curl` → 000), direktori scratch dihapus.

**sha256 DB live `data/kmpanjat.db`:** `c911913241ff48648f1360041ba6bb41a6fe5e0492b21a2c5d5e89e9c6b513eb` — **identik sebelum dan sesudah** sesi QA. Tabel `problem_watchlist` saat itu hanya ada di DB scratch. Setelah restart produksi hash berubah jadi `c5f6d22190f77df0fe6533c1a64343cd0f01ba0c568992684e44ce1215cea157` — perubahan berasal dari DDL tabel baru, bukan data uji (hitungan baris sama).

**Mobile 360×740** (device metrics override, mobile=true):

- `/w/xwasi`, `/w/xwasi/p/5`, `/w/xwasi/create`, `/w/xwasi/leaderboard`: `overflowX === false` di keempatnya (scrollWidth 360 = innerWidth 360).
- `.btn-sm` = 59×**40** px, `.view-toggle-btn` = 40×**38** px, `.wall-zoom-icon-btn` = 40×**40** px — semua memenuhi target sentuh plan.
- `brand-sub` = `2 papan • 247 hold` (2 panel aktif terdeteksi dari `active_snapshots`).

**Desktop 1280×800**:

- `AuthModal`: `role="dialog"`, `aria-modal="true"`, `aria-labelledby="auth-modal-title"`, `<strong id="auth-modal-title">` ada. Tekan `Escape` → `stillOpenAfterEsc === false`.
- Klik `.user-pill` → muncul `.logout-confirm` dengan tombol `["Keluar","Batal"]`, `role="group"`, `aria-label="Konfirmasi keluar"`; user tetap login sampai `Keluar` diklik. Klik `Batal` menutup konfirmasi.
- Watchlist di list: klik bookmark → `aria-pressed` berubah `false → true`. `?watchlist=1` → 1 kartu (`/w/xwasi/p/5`), counter `1 jalur`. Detail jalur menampilkan `★ Tersimpan`.
- Back dari detail mempertahankan query: `?watchlist=1` → `← Jalur` → `/w/xwasi?watchlist=1`; `?grade=4` → `/w/xwasi?grade=4`.
- Log `Send` di `/w/xwasi/p/5` → `FIRST ASCENT!` (jalur belum punya FA, perilaku lama), lalu badge di list berisi `["Send","FA: qatester"]`. Filter `?unsent=1` → 3 jalur, `/w/xwasi/p/5` tidak muncul.
- `/w/xwasi/create`: tombol brush = `["Start","Tangan","Kaki","Top"]`; leaf text legend `Start`/`Top` terverifikasi ada.
- `/w/xwasi/p/99999`: `.error-box` = "Jalur tidak ditemukan" + link `← Kembali ke Daftar Jalur`.
- `overflowX === false` di browse/detail/leaderboard/create; `window.__qa_errors` kosong (collector `error` + `unhandledrejection` dipasang di halaman).
- Bonus (Task 5 headline): plain `wheel` di canvas → zoom tetap `1.0x` (halaman yang scroll); `ctrlKey+wheel` → `1.1x`.

## Deviasi dari plan

1. **Task 4 menyentuh `web/src/styles.css`** (plan hanya mencantumkan `ProblemViewPage.tsx`). Kelas `btn-watchlist-active` yang diminta plan belum ada di CSS; tanpa itu tombol Watchlist di detail tidak punya state aktif. Ditambahkan minimal (warna `--warning`, border/background kuning transparan) di commit Task 4.
2. **Task 5 `.btn-sm` base 40px** ikut memperbesar tombol di halaman daftar (bukan hanya canvas). Sesuai instruksi plan (base mobile 40px, desktop 36px lewat media query) — hanya dicatat karena efeknya lebih luas dari halaman detail.
3. **`onWheel` native listener & narrowing TS**: TS menolak `wrap.getBoundingClientRect()` di dalam fungsi nested (error LSP `'wrap' is possibly 'null'`), jadi handler memakai `wrapRef.current?.getBoundingClientRect()` dengan guard `if (!box) return;`.
4. **`AuthModal`**: listener Escape harus dideklarasikan sebelum early return `if (!open) return null`, kalau tidak melanggar rules-of-hooks.
5. **Tombol bookmark di card/list berada di dalam `<Link>`** (nested interactive element). Klik dihentikan dengan `preventDefault` + `stopPropagation`, sesuai instruksi plan, tapi ini tetap invalid secara HTML semantics (bukan bug fungsional; kandidat refactor: stretched-link pattern).
6. **Login QA tidak mengetik PIN**: sesi dibuat dengan `Network.setCookie` memakai token dari respons register akun uji di DB scratch.
7. Data uji: attempt `send` dan 1 baris `problem_watchlist` hanya ada di DB scratch yang sudah dihapus.

## Yang belum diuji

- Perangkat fisik: pinch-zoom dua jari di iOS Safari / Chrome Android, `touch-action` di canvas, dan safe-area.
- Visual `:focus-visible` (hanya dicek via CSS rule, tidak ada screenshot perbandingan).
- Isolasi watchlist antar dua user berbeda (hanya 1 user uji).
- Kebocoran state antar halaman setelah logout (token session di DB scratch dihapus bersama scratch dir).
- Uji beban nyata (banyak user menulis watchlist bersamaan) — belum ada.

## Perintah re-verify (read-only, tanpa menyentuh DB live)

```bash
cd /data/home/kmpanjat
npm run build && npm test
grep -rnE ">\s*(Hand|Foot)\s*<|label:\s*'(Hand|Foot)'" web/src/ || echo "clean"
sha256sum data/kmpanjat.db   # bandingkan dengan hash di atas
git log --oneline -6
```

Untuk uji UI ulang: salin DB (`sqlite3` backup API) ke direktori scratch, jalankan
`PORT=3459 DATA_DIR=<scratch> DB_PATH=<scratch>/kmpanjat.db UPLOAD_DIR=<scratch>/uploads PUBLIC_DIR=$PWD/public node dist/server.js`,
lalu buka `http://127.0.0.1:3459/w/xwasi`.
