import path from 'node:path';

export interface AppConfig {
  port: number;
  host: string;
  dataDir: string;
  dbPath: string;
  uploadDir: string;
  publicDir: string;
  adminNickname: string;
  adminPin: string;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
  const portRaw = Number(env.PORT ?? '3456');
  const port = Number.isInteger(portRaw) && portRaw > 0 ? portRaw : 3456;
  const host = env.HOST?.trim() || '127.0.0.1';
  const dataDir = path.resolve(env.DATA_DIR?.trim() || './data');
  const dbPath = path.resolve(env.DB_PATH?.trim() || path.join(dataDir, 'kmpanjat.db'));
  const uploadDir = path.resolve(env.UPLOAD_DIR?.trim() || path.join(dataDir, 'uploads'));
  const publicDir = path.resolve(env.PUBLIC_DIR?.trim() || './public');
  const adminNickname = env.ADMIN_NICKNAME?.trim() || 'admin';
  const adminPin = env.ADMIN_PIN?.trim() || '1234';

  return {
    port,
    host,
    dataDir,
    dbPath,
    uploadDir,
    publicDir,
    adminNickname,
    adminPin,
  };
}
