import path from 'node:path';
import type { HoldDetectorConfig } from './services/holdDetector.js';

export interface AppConfig {
  port: number;
  host: string;
  dataDir: string;
  dbPath: string;
  uploadDir: string;
  publicDir: string;
  adminNickname: string;
  adminPin: string;
  holdDetector: HoldDetectorConfig | null;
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

  const detectorUrl = env.HOLD_DETECTOR_URL?.trim();
  const holdDetector: HoldDetectorConfig | null = detectorUrl
    ? {
        url: detectorUrl,
        apiKey: env.HOLD_DETECTOR_API_KEY?.trim() || '',
        model: env.HOLD_DETECTOR_MODEL?.trim() || 'aistudio/gemini-3.8-flash',
        reasoningEffort: env.HOLD_DETECTOR_REASONING_EFFORT?.trim() || 'low',
      }
    : null;

  return {
    port,
    host,
    dataDir,
    dbPath,
    uploadDir,
    publicDir,
    adminNickname,
    adminPin,
    holdDetector,
  };
}
