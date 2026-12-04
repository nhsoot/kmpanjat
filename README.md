# KMPanjat — Boulder XWASI Web App

Aplikasi web mobile-first untuk sistem boulder wall komunitas (foto wall interaktif, kalibrasi hold, jalur Normal & Add-On berurut, log percobaan Try/Send/Flash, deteksi First Ascent, Remix pasca-reset parsial, dan leaderboard).

## Stack
- Backend: Node.js 22 (`node:sqlite` WAL + FKs), Hono, Zod, Sharp (re-encode semua upload ke WebP)
- Frontend: React + Vite + React Router (`web/` -> build ke `public/`)

## Menjalankan Secara Lokal

```bash
npm install
npm install --prefix web
npm run build
ADMIN_NICKNAME=admin ADMIN_PIN=1234 npm start
```

Buka `http://localhost:3000`.

## Docker Compose

```bash
cp .env.example .env
# Ubah ADMIN_PIN di .env sebelum deploy
docker compose up -d --build
```

## Pengujian

```bash
npm test
npm run build
```
