import fs from 'node:fs';
import path from 'node:path';

export interface HoldDetectorConfig {
  url: string;
  apiKey: string;
  model: string;
  reasoningEffort?: string;
}

export interface DetectedHoldCandidate {
  x: number;
  y: number;
  radius: number;
  rx: number;
  ry: number;
}

export interface ExistingHoldPoint {
  x: number;
  y: number;
  radius: number;
}

export interface DetectHoldsResult {
  candidates: DetectedHoldCandidate[];
  skippedExisting: number;
  model: string;
}

export interface DetectHoldsParams {
  imagePath: string;
  uploadDir: string;
  width: number;
  height: number;
  existingHolds: ExistingHoldPoint[];
  config: HoldDetectorConfig;
}

export type DetectHoldsFn = (params: DetectHoldsParams) => Promise<DetectHoldsResult>;

export class HoldDetectionError extends Error {
  readonly status: 400 | 404 | 502 | 503;

  constructor(status: 400 | 404 | 502 | 503, message: string) {
    super(message);
    this.name = 'HoldDetectionError';
    this.status = status;
  }
}

const DETECT_PROMPT =
  'Detect EVERY climbing hold and climbing volume mounted on the bouldering wall in this image ' +
  '(including large volumes/slopers, medium jugs/edges, and small crimps/footholds). ' +
  'Do NOT detect painted geometric patterns on the wooden wall panels, screws, T-nut holes, or background floor/ceiling.\n' +
  'Return ONLY a JSON array of bounding boxes in Gemini standard 0-1000 normalized coordinates: ' +
  '[{"box_2d": [ymin, xmin, ymax, xmax]}, ...]. No markdown, no explanation.';

function clamp(v: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, v));
}

function round4(v: number): number {
  return Math.round(v * 10000) / 10000;
}

function extractJsonArrayText(raw: string): string {
  let s = raw.trim();
  const fenceMatch = s.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fenceMatch?.[1]) {
    s = fenceMatch[1].trim();
  }
  const start = s.indexOf('[');
  const end = s.lastIndexOf(']');
  if (start >= 0 && end > start) {
    return s.slice(start, end + 1);
  }
  return s;
}

function extractBoxesFallback(raw: string): number[][] {
  const boxes: number[][] = [];
  const re =
    /"box_2d"\s*:\s*\[\s*(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)\s*\]/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(raw)) !== null) {
    boxes.push([Number(m[1]), Number(m[2]), Number(m[3]), Number(m[4])]);
  }
  return boxes;
}

export function parseAndFilterDetections(
  rawText: string,
  width: number,
  height: number,
  existingHolds: ExistingHoldPoint[] = []
): { candidates: DetectedHoldCandidate[]; skippedExisting: number } {
  let items: unknown[] | null = null;
  try {
    const parsed: unknown = JSON.parse(extractJsonArrayText(rawText));
    if (Array.isArray(parsed)) {
      items = parsed;
    }
  } catch {
    // Fall back to regex extraction for truncated or slightly malformed JSON arrays
  }

  if (!items) {
    const fallbackBoxes = extractBoxesFallback(rawText);
    if (fallbackBoxes.length === 0) {
      throw new HoldDetectionError(502, 'Respon detektor hold tidak berupa JSON yang valid');
    }
    items = fallbackBoxes;
  }

  const safeW = width > 0 ? width : 1000;
  const safeH = height > 0 ? height : 1000;
  const aspect = safeH / safeW;

  const rawCandidates: DetectedHoldCandidate[] = [];
  for (const item of items) {
    const box =
      item && typeof item === 'object' && Array.isArray((item as { box_2d?: unknown }).box_2d)
        ? (item as { box_2d: unknown[] }).box_2d
        : Array.isArray(item)
          ? item
          : null;

    if (!box || box.length !== 4) continue;
    const nums = box.map((n) => Number(n));
    if (nums.some((n) => !Number.isFinite(n))) continue;

    const [ymin, xmin, ymax, xmax] = nums as [number, number, number, number];
    if (ymin < 0 || xmin < 0 || ymax > 1000 || xmax > 1000) continue;
    if (ymax <= ymin || xmax <= xmin) continue;

    const boxW = xmax - xmin;
    const boxH = ymax - ymin;
    // Skip absurdly huge boxes (whole panel/background) or microscopic noise
    if (boxW > 360 || boxH > 360 || boxW < 4 || boxH < 4) continue;

    const x = round4(clamp((xmin + xmax) / 2000, 0, 1));
    const y = round4(clamp((ymin + ymax) / 2000, 0, 1));

    const bwPx = (boxW / 1000) * safeW;
    const bhPx = (boxH / 1000) * safeH;
    const avgDimPx = (bwPx + bhPx) / 2;
    const radius = round4(clamp((avgDimPx * 0.48) / safeW, 0.012, 0.08));
    // Half-axes normalized to width (rx) and height (ry), +4% pad so corners fit cleanly
    const rx = round4(clamp((boxW / 2000) * 1.04, 0.01, 0.2));
    const ry = round4(clamp((boxH / 2000) * 1.04, 0.008, 0.2));

    rawCandidates.push({ x, y, radius, rx, ry });
  }

  const distNorm = (a: { x: number; y: number }, b: { x: number; y: number }) =>
    Math.hypot(a.x - b.x, (a.y - b.y) * aspect);

  // Deduplicate overlapping/nested candidates (keep first / larger priority)
  const deduped: DetectedHoldCandidate[] = [];
  for (const cand of rawCandidates) {
    const overlapsCandidate = deduped.some(
      (kept) => distNorm(cand, kept) < Math.max(cand.radius, kept.radius) * 0.6
    );
    if (!overlapsCandidate) {
      deduped.push(cand);
    }
  }

  // Filter out candidates already matching an active hold in DB
  let skippedExisting = 0;
  const candidates: DetectedHoldCandidate[] = [];
  for (const cand of deduped) {
    const matchesExisting = existingHolds.some(
      (ex) => distNorm(cand, ex) < Math.max(cand.radius, ex.radius) * 0.65
    );
    if (matchesExisting) {
      skippedExisting += 1;
    } else {
      candidates.push(cand);
    }
  }

  return { candidates: candidates.slice(0, 400), skippedExisting };
}

export async function detectHoldsFromImage(params: DetectHoldsParams): Promise<DetectHoldsResult> {
  const resolvedDir = path.resolve(params.uploadDir);
  const resolvedImg = path.resolve(params.imagePath);
  if (!resolvedImg.startsWith(resolvedDir + path.sep) || !fs.existsSync(resolvedImg)) {
    throw new HoldDetectionError(404, 'File foto snapshot tidak ditemukan di server');
  }

  const b64 = fs.readFileSync(resolvedImg).toString('base64');
  const body: Record<string, unknown> = {
    model: params.config.model,
    temperature: 0.1,
    max_tokens: 8192,
    messages: [
      {
        role: 'user',
        content: [
          { type: 'text', text: DETECT_PROMPT },
          { type: 'image_url', image_url: { url: `data:image/webp;base64,${b64}` } },
        ],
      },
    ],
  };

  if (params.config.reasoningEffort) {
    body.reasoning_effort = params.config.reasoningEffort;
  }

  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
  };
  if (params.config.apiKey) {
    headers.Authorization = `Bearer ${params.config.apiKey}`;
  }

  let res: Response;
  try {
    res = await fetch(params.config.url, {
      method: 'POST',
      headers,
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(90_000),
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'timeout';
    throw new HoldDetectionError(502, `Gagal menghubungi layanan auto-deteksi (${msg})`);
  }

  if (!res.ok) {
    throw new HoldDetectionError(502, `Layanan auto-deteksi mengembalikan HTTP ${res.status}`);
  }

  const json = (await res.json()) as {
    choices?: Array<{ message?: { content?: string | Array<{ text?: string }> } }>;
  };

  const rawContent = json.choices?.[0]?.message?.content;
  const textContent =
    typeof rawContent === 'string'
      ? rawContent
      : Array.isArray(rawContent)
        ? rawContent.map((p) => p.text ?? '').join('\n')
        : '';

  if (!textContent.trim()) {
    throw new HoldDetectionError(502, 'Layanan auto-deteksi mengembalikan respon kosong');
  }

  const { candidates, skippedExisting } = parseAndFilterDetections(
    textContent,
    params.width,
    params.height,
    params.existingHolds
  );

  return {
    candidates,
    skippedExisting,
    model: params.config.model,
  };
}
