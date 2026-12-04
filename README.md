# KMPAnjat — Boulder XWASI Web App

Aplikasi PWA mobile-first untuk sistem boulder wall komunitas (foto wall interaktif dengan pinch-zoom, kalibrasi hold, jalur Normal & Add-On berurut, log percobaan Try/Send/Flash, deteksi First Ascent, Remix pasca-reset parsial, dan leaderboard 4 tab).

## Stack
- Backend: Node.js 22 (`node:sqlite` WAL + FKs), Hono, Zod, Sharp (re-encode semua upload ke WebP)
- Frontend: React + Vite + React Router + PWA Service Worker (`web/` -> build ke `public/`)

## Pengembangan Lokal

```bash
npm install
npm install --prefix web

# Dev mode (backend :3456 + Vite dev server)
npm run dev
npm --prefix web run dev

# Build & test
npm test
npm run build
```

## Konfigurasi Produksi (S20+ Host)

Salin `.env.example` ke `.env` dan ubah `ADMIN_PIN` dengan PIN yang kuat:

```env
PORT=3456
HOST=127.0.0.1
DATA_DIR=/data/home/kmpanjat/data
ADMIN_NICKNAME=admin
ADMIN_PIN=<ganti-pin-kuat>
```

Jalankan server produksi:

```bash
npm run build
node dist/server.js
```

Buka `http://127.0.0.1:3456/w/xwasi`.

## Cloudflare Zero Trust Tunnel (`s20-omni`)

Tambahkan Public Hostname pada tunnel `s20-omni`:
- Hostname: `kmpanjat.<domain>`
- Service: `http://127.0.0.1:3456`
- Rekomendasi batas ukuran body upload di proxy/WAF: `<= 15 MB` (server menolak upload > 12 MB).

Catatan: integrasi service supervisor `/usr/local/bin/hermes-vps-ctl` dijalankan sebagai langkah operasional terpisah setelah review selesai.

## Backup SQLite WAL yang Aman

Jangan menyalin file `.db` mentah dengan `cp` saat server hidup (bisa korup atau tertinggal di `-wal`). Gunakan `.backup()` Python:

```bash
python3 -c "import sqlite3; src=sqlite3.connect('/data/home/kmpanjat/data/kmpanjat.db'); dst=sqlite3.connect('/data/home/kmpanjat/data/kmpanjat-backup.db'); src.backup(dst); dst.close(); src.close()"
```
