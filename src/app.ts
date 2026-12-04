import fs from 'node:fs';
import path from 'node:path';
import { Hono } from 'hono';
import type { DatabaseSync } from 'node:sqlite';
import { ZodError } from 'zod';
import type { AppEnv } from './middleware/auth.js';
import { AuthError } from './services/auth.js';
import { UploadRejectedError } from './services/upload.js';
import {
  HoldDetectionError,
  type DetectHoldsFn,
  type HoldDetectorConfig,
} from './services/holdDetector.js';
import { createAuthRoutes } from './routes/auth.js';
import { createWallRoutes, createUploadRoutes } from './routes/walls.js';
import { createSnapshotHoldsRoutes, createHoldRoutes } from './routes/holds.js';
import { createWallGradeRoutes, createGradeRoutes } from './routes/grades.js';
import { createWallProblemRoutes, createProblemRoutes } from './routes/problems.js';
import { createProblemAttemptsRoutes, createWallFeedRoutes } from './routes/attempts.js';
import { createWallLeaderboardRoutes } from './routes/leaderboard.js';

export interface CreateAppOptions {
  db: DatabaseSync;
  uploadDir: string;
  publicDir: string;
  holdDetector?: HoldDetectorConfig | null;
  detectHoldsFn?: DetectHoldsFn;
}

const MIME_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.txt': 'text/plain; charset=utf-8',
};

export function createApp(options: CreateAppOptions): Hono<AppEnv> {
  const { db, uploadDir, publicDir } = options;
  const app = new Hono<AppEnv>();

  app.use('*', async (c, next) => {
    await next();
    const headers = new Headers(c.res.headers);
    headers.set('X-Content-Type-Options', 'nosniff');
    headers.set('X-Frame-Options', 'DENY');
    headers.set('Referrer-Policy', 'strict-origin-when-cross-origin');
    c.res = new Response(c.res.body, {
      status: c.res.status,
      statusText: c.res.statusText,
      headers,
    });
  });

  app.get('/api/health', (c) => {
    const row = db.prepare('SELECT COUNT(*) AS count FROM walls').get() as { count: number };
    return c.json({ ok: true, db: true, wall_count: row.count }, 200);
  });

  app.route('/api/auth', createAuthRoutes(db));

  app.route('/api/walls', createWallRoutes(db, uploadDir));
  app.route('/api/walls', createWallGradeRoutes(db));
  app.route('/api/walls', createWallProblemRoutes(db));
  app.route('/api/walls', createWallFeedRoutes(db));
  app.route('/api/walls', createWallLeaderboardRoutes(db));

  app.route(
    '/api/snapshots',
    createSnapshotHoldsRoutes(db, {
      uploadDir,
      holdDetector: options.holdDetector ?? null,
      detectHoldsFn: options.detectHoldsFn,
    })
  );
  app.route('/api/holds', createHoldRoutes(db));
  app.route('/api/grades', createGradeRoutes(db));

  app.route('/api/problems', createProblemRoutes(db));
  app.route('/api/problems', createProblemAttemptsRoutes(db));

  app.route('/uploads', createUploadRoutes(uploadDir));

  app.all('/api/*', (c) => c.json({ error: 'Not found' }, 404));

  app.onError((err, c) => {
    if (err instanceof AuthError) {
      return c.json({ error: err.message }, err.status);
    }
    if (err instanceof UploadRejectedError) {
      return c.json({ error: err.message }, err.status);
    }
    if (err instanceof HoldDetectionError) {
      return c.json({ error: err.message }, err.status);
    }
    if (err instanceof ZodError) {
      return c.json({ error: err.issues[0]?.message ?? 'Validation error' }, 400);
    }
    console.error('[kmpanjat] unhandled error:', err);
    return c.json({ error: 'Internal server error' }, 500);
  });

  const resolvedPublicDir = path.resolve(publicDir);
  app.get('*', (c) => {
    let reqPath: string;
    try {
      reqPath = decodeURIComponent(c.req.path);
    } catch {
      return c.json({ error: 'Path tidak valid' }, 400);
    }
    if (reqPath.startsWith('/api/') || reqPath === '/api') {
      return c.json({ error: 'Not found' }, 404);
    }

    const rel = reqPath.replace(/^\/+/, '');
    if (rel) {
      const candidate = path.resolve(resolvedPublicDir, rel);
      if (
        candidate.startsWith(resolvedPublicDir + path.sep) &&
        fs.existsSync(candidate) &&
        fs.statSync(candidate).isFile()
      ) {
        const ext = path.extname(candidate).toLowerCase();
        const contentType = MIME_TYPES[ext] ?? 'application/octet-stream';
        const cacheControl = rel.startsWith('assets/')
          ? 'public, max-age=31536000, immutable'
          : 'no-cache';
        const bytes = fs.readFileSync(candidate);
        return new Response(bytes, {
          status: 200,
          headers: {
            'Content-Type': contentType,
            'Cache-Control': cacheControl,
          },
        });
      }
    }

    const indexPath = path.join(resolvedPublicDir, 'index.html');
    if (fs.existsSync(indexPath)) {
      const html = fs.readFileSync(indexPath, 'utf8');
      return c.html(html, 200, { 'Cache-Control': 'no-cache' });
    }

    return c.text('Frontend bundle not built yet', 404);
  });

  return app;
}
