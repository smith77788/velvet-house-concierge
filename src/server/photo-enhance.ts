import { promises as fs } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { dbAvailable, ensureSchema, sql } from "./db";
import {
  MAX_INPUT_PIXELS,
  ORIGINALS_DIR,
  UPLOAD_DIR,
  hasAllVariants,
  lastPhotoRequestAt,
  originalOf,
  variantFiles,
  warmVariants,
} from "./uploads";
import { withDistributedJobLock } from "./distributed-job-lock";

// Neural upscaling of profile photos (Real-ESRGAN, realesr-general-x4v3).
//
// Photos mostly arrive from Telegram, which keeps at most ~1280 px and
// compresses them. Each stored photo below ENHANCE_BELOW px is upscaled ×4
// by the network, then brought down to TARGET_SIDE with Lanczos: sharper
// edges and hair, no JPEG blocks. The model blends the standard and the
// "weak denoise" variants 50/50 (Real-ESRGAN's own default), which keeps skin
// texture natural instead of plastic; it restores clarity, not features.
//
// A background worker goes through the photos one at a time, in one thread,
// and pauses whenever guests are loading photos, so the site stays fast.
// Before that it makes the missing resized copies of every photo. The
// enhanced copy gets a new name (<name>-hd.webp) and the photo row points to
// it; the original moves to .originals/, which is never served, so a
// closed-catalogue original can't be opened without a signature. Deleting the
// photo deletes both. PHOTO_ENHANCE=0 turns the upscaling off.

/** Photos this large already look sharp: left as they are. */
export const ENHANCE_BELOW = 2000;
/** Longest side of an enhanced photo. */
export const TARGET_SIDE = 2560;
const SCALE = 4;
/** Network input tile and the overlap that hides tile seams. */
const TILE = 192;
const PAD = 12;
const MODEL_FILE = "realesr-general-x4v3-dn05.onnx";

/** "<base>-hd.webp" for an enhanced copy; null when the name is already one. */
export function enhancedName(name: string): string | null {
  const base = path.basename(name, path.extname(name));
  return base.endsWith("-hd") ? null : `${base}-hd.webp`;
}

/** Size after enhancement: ×4, capped at TARGET_SIDE on the longest side. */
export function targetSize(width: number, height: number): { width: number; height: number } {
  const k = Math.min(SCALE, TARGET_SIDE / Math.max(width, height));
  return { width: Math.round(width * k), height: Math.round(height * k) };
}

/** Tile grid over an image: input rectangles with their padded reads. */
export function tiles(width: number, height: number, tile = TILE, pad = PAD) {
  const out: {
    x: number;
    y: number;
    w: number;
    h: number;
    px: number;
    py: number;
    pw: number;
    ph: number;
  }[] = [];
  for (let y = 0; y < height; y += tile) {
    for (let x = 0; x < width; x += tile) {
      const w = Math.min(tile, width - x);
      const h = Math.min(tile, height - y);
      const px = Math.max(0, x - pad);
      const py = Math.max(0, y - pad);
      const pw = Math.min(width, x + w + pad) - px;
      const ph = Math.min(height, y + h + pad) - py;
      out.push({ x, y, w, h, px, py, pw, ph });
    }
  }
  return out;
}

// `onnxruntime-node` re-exports the common runtime types differently across
// its CJS/ESM builds. Keep the worker's small runtime contract local so the
// server typecheck does not depend on the package's module-resolution mode.
type Session = {
  run(feeds: Record<string, unknown>): Promise<{ output: { data: Float32Array } }>;
};
type Ort = {
  InferenceSession: {
    create(model: string, options: Record<string, unknown>): Promise<Session>;
  };
  Tensor: new (type: string, data: Float32Array, dims: number[]) => unknown;
};
let sessionPromise: Promise<{ ort: Ort; session: Session } | null> | undefined;

function modelPath(): string {
  return process.env.PHOTO_ENHANCE_MODEL || path.resolve("models", MODEL_FILE);
}

/** The network, loaded once; null when the runtime or the model is missing. */
function loadModel(): Promise<{ ort: Ort; session: Session } | null> {
  sessionPromise ??= (async () => {
    try {
      // Loaded from node_modules at run time, not bundled: the package finds
      // its native binary by a path relative to its own files.
      const ort = createRequire(path.join(process.cwd(), "index.js"))("onnxruntime-node") as Ort;
      const threads = Math.max(1, Number(process.env.PHOTO_ENHANCE_THREADS) || 1);
      const session = await ort.InferenceSession.create(modelPath(), {
        intraOpNumThreads: threads,
        interOpNumThreads: 1,
        executionMode: "sequential",
        graphOptimizationLevel: "all",
      });
      return { ort, session };
    } catch (e) {
      console.error("[enhance] model unavailable:", (e as Error).message);
      return null;
    }
  })();
  return sessionPromise;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * Wait while guests are loading photos (and a few seconds after), so the
 * network never competes with them for the CPU. PHOTO_ENHANCE_QUIET_MS sets
 * the quiet period (tests use 0).
 */
async function stepAside(): Promise<void> {
  const quiet = Number(process.env.PHOTO_ENHANCE_QUIET_MS ?? 5000);
  while (quiet > 0 && Date.now() - lastPhotoRequestAt() < quiet) await sleep(500);
  await sleep(0);
}

/**
 * Upscale one photo. Returns the enhanced WebP, or null when the photo is
 * already large enough (or the model is unavailable).
 */
export async function enhancePhoto(input: Buffer): Promise<Buffer | null> {
  const model = await loadModel();
  if (!model) return null;
  const sharp = (await import("sharp")).default;
  const { data, info } = await sharp(input, { limitInputPixels: MAX_INPUT_PIXELS })
    .rotate()
    .removeAlpha()
    .toColourspace("srgb")
    .raw()
    .toBuffer({ resolveWithObject: true });
  const { width, height } = info;
  if (Math.max(width, height) >= ENHANCE_BELOW) return null;

  const W = width * SCALE;
  const H = height * SCALE;
  const out = Buffer.alloc(W * H * 3);
  for (const t of tiles(width, height)) {
    const plane = t.pw * t.ph;
    const chw = new Float32Array(3 * plane);
    for (let yy = 0; yy < t.ph; yy++) {
      for (let xx = 0; xx < t.pw; xx++) {
        const src = ((t.py + yy) * width + (t.px + xx)) * 3;
        const dst = yy * t.pw + xx;
        chw[dst] = data[src] / 255;
        chw[plane + dst] = data[src + 1] / 255;
        chw[2 * plane + dst] = data[src + 2] / 255;
      }
    }
    const tensor = new model.ort.Tensor("float32", chw, [1, 3, t.ph, t.pw]);
    const result = await model.session.run({ input: tensor });
    const y = result.output.data as Float32Array;
    const ow = t.pw * SCALE;
    const oplane = ow * t.ph * SCALE;
    // Keep only the tile itself; the padding was there to avoid seams.
    const ox0 = (t.x - t.px) * SCALE;
    const oy0 = (t.y - t.py) * SCALE;
    for (let yy = 0; yy < t.h * SCALE; yy++) {
      for (let xx = 0; xx < t.w * SCALE; xx++) {
        const s = (oy0 + yy) * ow + (ox0 + xx);
        const d = ((t.y * SCALE + yy) * W + (t.x * SCALE + xx)) * 3;
        for (let c = 0; c < 3; c++) {
          const v = y[c * oplane + s] * 255 + 0.5;
          out[d + c] = v < 0 ? 0 : v > 255 ? 255 : v;
        }
      }
    }
    // Guests first: pause while they are looking at photos.
    await stepAside();
  }
  const size = targetSize(width, height);
  return await sharp(out, { raw: { width: W, height: H, channels: 3 } })
    .resize(size.width, size.height, { kernel: "lanczos3" })
    .webp({ quality: 90, smartSubsample: true, effort: 5 })
    .toBuffer();
}

// ---------- background worker ----------

let schemaReady: Promise<void> | null = null;
export function ensureEnhanceSchema(): Promise<void> {
  schemaReady ??= (async () => {
    await ensureSchema();
    await sql()`
      CREATE TABLE IF NOT EXISTS photo_enhance_log (
        file_name TEXT PRIMARY KEY,
        status TEXT NOT NULL,
        result TEXT,
        error TEXT,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now()
      )`;
  })().catch((e) => {
    schemaReady = null;
    throw e;
  });
  return schemaReady;
}

/** Stored photos not tried yet: published ones first, top and featured first. */
async function nextPhoto(): Promise<{ id: string; file_name: string } | null> {
  const [row] = await sql()<{ id: string; file_name: string }[]>`
    SELECT ph.id, ph.file_name
    FROM photos ph
    JOIN profiles p ON p.id = ph.profile_id
    WHERE ph.file_name NOT LIKE 'http%'
      AND ph.file_name NOT LIKE '%-hd.webp'
      AND NOT EXISTS (SELECT 1 FROM photo_enhance_log l WHERE l.file_name = ph.file_name)
    ORDER BY (p.status = 'published') DESC,
             (p.top_until IS NOT NULL AND p.top_until > now()) DESC,
             p.featured DESC, ph.sort_order ASC, p.created_at DESC
    LIMIT 1`;
  return row ?? null;
}

async function logResult(name: string, status: string, result?: string, error?: string) {
  await ensureEnhanceSchema();
  await sql()`
    INSERT INTO photo_enhance_log ${sql()({
      file_name: name,
      status,
      result: result ?? null,
      error: error ?? null,
    })}
    ON CONFLICT (file_name) DO UPDATE SET status = EXCLUDED.status, result = EXCLUDED.result,
      error = EXCLUDED.error, created_at = now()`;
}

/** Enhance one stored photo and point its row to the new file. */
export async function enhanceStoredPhoto(row: { id: string; file_name: string }): Promise<string> {
  const name = row.file_name;
  const hd = enhancedName(name);
  if (!hd) return "skipped";
  const source = await fs.readFile(path.join(UPLOAD_DIR, name)).catch(() => null);
  if (!source) {
    await logResult(name, "missing");
    return "missing";
  }
  const better = await enhancePhoto(source);
  if (!better) {
    await logResult(name, "skipped");
    return "skipped";
  }
  await fs.writeFile(path.join(UPLOAD_DIR, hd), better);
  const updated = await sql()`
    UPDATE photos SET file_name = ${hd} WHERE id = ${row.id} AND file_name = ${name}`;
  if (updated.count === 0) {
    // The photo was deleted or replaced meanwhile.
    await fs.unlink(path.join(UPLOAD_DIR, hd)).catch(() => {});
    await logResult(name, "gone");
    return "gone";
  }
  // The original leaves the served folder (closed-catalogue privacy), and its
  // resized copies go away with it.
  await fs.mkdir(ORIGINALS_DIR, { recursive: true });
  await fs.rename(path.join(UPLOAD_DIR, name), originalOf(hd)!);
  await Promise.all(variantFiles(name).map((f) => fs.unlink(f).catch(() => {})));
  // The new copy's resized versions are ready before any guest asks.
  await warmVariants(hd);
  await logResult(name, "done", hd);
  return "done";
}

export type EnhanceStats = { done: number; skipped: number; failed: number; left: number };

export async function enhanceStats(): Promise<EnhanceStats> {
  await ensureEnhanceSchema();
  const [r] = await sql()<EnhanceStats[]>`
    SELECT
      (SELECT COUNT(*)::int FROM photo_enhance_log WHERE status = 'done') AS done,
      (SELECT COUNT(*)::int FROM photo_enhance_log WHERE status = 'skipped') AS skipped,
      (SELECT COUNT(*)::int FROM photo_enhance_log WHERE status = 'failed') AS failed,
      (SELECT COUNT(*)::int FROM photos ph
        WHERE ph.file_name NOT LIKE 'http%' AND ph.file_name NOT LIKE '%-hd.webp'
          AND NOT EXISTS (SELECT 1 FROM photo_enhance_log l WHERE l.file_name = ph.file_name)) AS left`;
  return r;
}

/** "Улучшение фото: …" for the bot status. */
export async function enhanceStatusLine(): Promise<string> {
  if (process.env.PHOTO_ENHANCE === "0") return "Улучшение фото: выключено (PHOTO_ENHANCE=0)";
  if (!dbAvailable()) return "Улучшение фото: — (БД не подключена)";
  try {
    const s = await enhanceStats();
    return (
      `Улучшение фото: готово ${s.done}, в очереди ${s.left}` +
      (s.skipped ? `, уже чёткие ${s.skipped}` : "") +
      (s.failed ? `, ошибок ${s.failed}` : "")
    );
  } catch {
    return "Улучшение фото: не удалось прочитать журнал";
  }
}

/**
 * Make the missing resized copies of every stored photo (one photo at a time,
 * pausing while guests browse), so no guest waits for a resize.
 */
export async function warmAllVariants(): Promise<number> {
  const rows = await sql()<{ file_name: string }[]>`
    SELECT DISTINCT file_name FROM photos WHERE file_name NOT LIKE 'http%'`;
  let made = 0;
  for (const { file_name } of rows) {
    if (stopped) break;
    if (await hasAllVariants(file_name)) continue;
    await stepAside();
    await warmVariants(file_name);
    // A missing or unreadable file gets no copies: not counted.
    if (await hasAllVariants(file_name)) made++;
  }
  if (made) console.log(`[enhance] resized copies made for ${made} photo(s)`);
  return made;
}

let started = false;
let stopped = false;

/** Work through unenhanced photos, then check for new ones every few minutes. */
export function startPhotoEnhancer(): void {
  if (started || !dbAvailable()) return;
  started = true;
  const enhance = process.env.PHOTO_ENHANCE !== "0";
  const loop = async () => {
    // Let the app settle after a deploy first.
    await sleep(60_000);
    // Resized copies of every photo first: they make the catalogue fast.
    await withDistributedJobLock("job:photo-enhance", warmAllVariants).catch((e) =>
      console.error("[enhance] warm-up failed:", e),
    );
    if (!enhance) return;
    while (!stopped) {
      try {
        const result = await withDistributedJobLock("job:photo-enhance", async () => {
          if (!(await loadModel())) return "disabled" as const;
          await ensureEnhanceSchema();
          const row = await nextPhoto();
          if (!row) return "empty" as const;
          const t = Date.now();
          try {
            const res = await enhanceStoredPhoto(row);
            console.log(`[enhance] ${row.file_name}: ${res} in ${Date.now() - t} ms`);
          } catch (e) {
            console.error(`[enhance] ${row.file_name} failed:`, e);
            await logResult(
              row.file_name,
              "failed",
              undefined,
              String((e as Error).message).slice(0, 300),
            );
          }
          return "worked" as const;
        });
        if (result.acquired && (result.value === "disabled" || result.value === "empty")) {
          if (result.value === "disabled") return;
          await sleep(10 * 60_000);
          continue;
        }
        // A pause between photos keeps the CPU free for guests.
        await sleep(2000);
      } catch (e) {
        console.error("[enhance] worker error:", e);
        await sleep(5 * 60_000);
      }
    }
  };
  void loop();
}

/** Tests: stop the worker loop. */
export function stopPhotoEnhancer(): void {
  stopped = true;
}
