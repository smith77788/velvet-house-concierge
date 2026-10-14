import { promises as fs } from "node:fs";
import path from "node:path";
import sharp from "sharp";

/** Small perceptual fingerprint used to flag reused or lightly edited photos. */
const GRID = 32;
const LOW = 8;
const MAX_INPUT_PIXELS = 100_000_000;

const uploadDir =
  process.env.UPLOAD_DIR ||
  (process.env.NODE_ENV === "production" ? "/data/uploads" : path.resolve(".data/uploads"));

/**
 * Build a 64-bit pHash from the image's luminance DCT. Re-encoding, resizing,
 * small crops and ordinary colour changes should keep most bits stable; this
 * is a warning signal for moderation, never an automatic merge decision.
 */
export async function photoFingerprint(buffer: Buffer): Promise<string | null> {
  try {
    const { data } = await sharp(buffer, { limitInputPixels: MAX_INPUT_PIXELS })
      .rotate()
      .resize(GRID, GRID, { fit: "fill" })
      .greyscale()
      .raw()
      .toBuffer({ resolveWithObject: true });

    const coeffs: number[] = [];
    for (let v = 0; v < LOW; v++) {
      for (let u = 0; u < LOW; u++) {
        let sum = 0;
        for (let y = 0; y < GRID; y++) {
          for (let x = 0; x < GRID; x++) {
            sum +=
              data[y * GRID + x] *
              Math.cos(((2 * x + 1) * u * Math.PI) / (2 * GRID)) *
              Math.cos(((2 * y + 1) * v * Math.PI) / (2 * GRID));
          }
        }
        coeffs.push(sum);
      }
    }
    const sorted = [...coeffs].sort((a, b) => a - b);
    const median = (sorted[31] + sorted[32]) / 2;
    let hash = 0n;
    for (const value of coeffs) hash = (hash << 1n) | BigInt(value >= median ? 1 : 0);
    return hash.toString(16).padStart(16, "0");
  } catch {
    return null;
  }
}

export async function photoFingerprintForFile(fileName: string): Promise<string | null> {
  const base = path.basename(fileName);
  if (!base || base !== fileName || fileName.startsWith("http")) return null;
  try {
    return await photoFingerprint(await fs.readFile(path.join(uploadDir, base)));
  } catch {
    return null;
  }
}

/** Number of changed bits between two 64-bit hexadecimal fingerprints. */
export function fingerprintDistance(a: string, b: string): number {
  if (!/^[0-9a-f]{16}$/i.test(a) || !/^[0-9a-f]{16}$/i.test(b)) return 64;
  let value = BigInt(`0x${a}`) ^ BigInt(`0x${b}`);
  let count = 0;
  while (value) {
    value &= value - 1n;
    count++;
  }
  return count;
}

