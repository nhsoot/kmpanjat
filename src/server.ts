import fs from 'node:fs';
import path from 'node:path';
import { serve } from '@hono/node-server';
import { loadConfig } from './config.js';
import { openDatabase } from './db/connection.js';
import { seedDefaults } from './db/seed.js';
import { createApp } from './app.js';

const cfg = loadConfig();
fs.mkdirSync(path.dirname(cfg.dbPath), { recursive: true });
fs.mkdirSync(cfg.uploadDir, { recursive: true });

const db = openDatabase(cfg.dbPath);
seedDefaults(db, {
  adminNickname: cfg.adminNickname,
  adminPin: cfg.adminPin,
});

const app = createApp({
  db,
  uploadDir: cfg.uploadDir,
  publicDir: cfg.publicDir,
  holdDetector: cfg.holdDetector,
});

const server = serve(
  {
    fetch: app.fetch,
    hostname: cfg.host,
    port: cfg.port,
  },
  (info) => {
    console.log(`kmpanjat listening on http://${info.address}:${info.port}`);
  }
);

function shutdown() {
  server.close(() => {
    db.close();
    process.exit(0);
  });
  if ('closeAllConnections' in server && typeof server.closeAllConnections === 'function') {
    server.closeAllConnections();
  }
}

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
