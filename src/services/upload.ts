import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import sharp from 'sharp';

export const DEFAULT_MAX_UPLOAD_BYTES = 12 * 1024 * 1024;
export const MAX_INPUT_PIXELS = 60_000_000;
export const MAX_DIMENSION = 2048;

const ALLOWED_EXTENSIONS = new Set(['.jpg', '.jpeg', '.png', '.webp']);
const BLOCKED_INNER_EXTENSIONS = new Set([
  'exe',
  'sh',
  'php',
  'js',
  'mjs',
  'cjs',
  'html',
  'htm',
  'svg',
  'bat',
  'cmd',
  'py',
  'pl',
]);

export class UploadRejectedError extends Error {
  readonly status: 400 | 413;
  constructor(message: string, status: 400 | 413 = 400) {
    super(message);
    this.name = 'UploadRejectedError';
    this.status = status;
  }
}

export interface SaveWallPhotoInput {
  buffer: Buffer;
  originalName: string;
  wallId: number;
  uploadDir: string;
  maxBytes?: number;
}

export interface SavedWallPhoto {
  filename: string;
  fullPath: string;
  width: number;
  height: number;
}

function extractValidatedExtension(originalName: string): '.jpg' | '.jpeg' | '.png' | '.webp' {
  const baseName = originalName.split(/[\\/]/).pop() ?? '';
  if (!baseName || baseName.includes('\0')) {
    throw new UploadRejectedError('Nama file tidak valid', 400);
  }
  const ext = path.posix.extname(baseName).toLowerCase();
  if (!ALLOWED_EXTENSIONS.has(ext)) {
    throw new UploadRejectedError('Format file harus JPG, PNG, atau WebP', 400);
  }
  const segments = baseName.toLowerCase().split('.');
  for (let i = 1; i < segments.length - 1; i++) {
    if (BLOCKED_INNER_EXTENSIONS.has(segments[i]!)) {
      throw new UploadRejectedError('Ekstensi ganda tidak diizinkan', 400);
    }
  }
  return ext as '.jpg' | '.jpeg' | '.png' | '.webp';
}

function hasValidMagicBytes(buffer: Buffer, ext: '.jpg' | '.jpeg' | '.png' | '.webp'): boolean {
  if (ext === '.jpg' || ext === '.jpeg') {
    return buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff;
  }
  if (ext === '.png') {
    return (
      buffer.length >= 8 &&
      buffer[0] === 0x89 &&
      buffer[1] === 0x50 &&
      buffer[2] === 0x4e &&
      buffer[3] === 0x47 &&
      buffer[4] === 0x0d &&
      buffer[5] === 0x0a &&
      buffer[6] === 0x1a &&
      buffer[7] === 0x0a
    );
  }
  if (ext === '.webp') {
    return (
      buffer.length >= 12 &&
      buffer.subarray(0, 4).toString('ascii') === 'RIFF' &&
      buffer.subarray(8, 12).toString('ascii') === 'WEBP'
    );
  }
  return false;
}

export async function saveWallPhoto(input: SaveWallPhotoInput): Promise<SavedWallPhoto> {
  const ext = extractValidatedExtension(input.originalName);
  const maxBytes = input.maxBytes ?? DEFAULT_MAX_UPLOAD_BYTES;

  if (input.buffer.length === 0) {
    throw new UploadRejectedError('File kosong', 400);
  }
  if (input.buffer.length > maxBytes) {
    throw new UploadRejectedError('Ukuran foto terlalu besar', 413);
  }
  if (!hasValidMagicBytes(input.buffer, ext)) {
    throw new UploadRejectedError('Isi file tidak cocok dengan format gambar', 400);
  }

  let outBuffer: Buffer;
  let width: number;
  let height: number;
  try {
    const result = await sharp(input.buffer, { limitInputPixels: MAX_INPUT_PIXELS })
      .rotate()
      .resize({
        width: MAX_DIMENSION,
        height: MAX_DIMENSION,
        fit: 'inside',
        withoutEnlargement: true,
      })
      .webp({ quality: 82 })
      .toBuffer({ resolveWithObject: true });
    outBuffer = result.data;
    width = result.info.width;
    height = result.info.height;
  } catch {
    throw new UploadRejectedError('Gagal memproses gambar (rusak atau resolusi terlalu besar)', 400);
  }

  const resolvedDir = path.resolve(input.uploadDir);
  fs.mkdirSync(resolvedDir, { recursive: true });

  const filename = `wall-${input.wallId}-${Date.now()}-${crypto.randomBytes(4).toString('hex')}.webp`;
  const dest = path.resolve(resolvedDir, filename);
  if (!dest.startsWith(resolvedDir + path.sep)) {
    throw new UploadRejectedError('Path tujuan tidak valid', 400);
  }

  fs.writeFileSync(dest, outBuffer, { flag: 'wx' });

  return {
    filename,
    fullPath: dest,
    width,
    height,
  };
}
