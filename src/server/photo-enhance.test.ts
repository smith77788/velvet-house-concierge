import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import sharp from "sharp";
import { beforeAll, describe, expect, it, vi } from "vitest";

// Neural upscaling with the real model (models/*.onnx) on small images.
const dir = mkdtempSync(path.join(tmpdir(), "enhance-"));
vi.stubEnv("UPLOAD_DIR", dir);
vi.stubEnv("PHOTO_ENHANCE_THREADS", "1");

let enh: typeof import("./photo-enhance");
beforeAll(async () => {
  enh = await import("./photo-enhance");
});

/** A noisy gradient, so the network has edges and texture to work on. */
async function sample(width: number, height: number): Promise<Buffer> {
  const px = Buffer.alloc(width * height * 3);
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 3;
      const edge = x > width / 2 ? 200 : 40;
      px[i] = edge;
      px[i + 1] = (y * 255) / height;
      px[i + 2] = (x * y) % 255;
    }
  return sharp(px, { raw: { width, height, channels: 3 } })
    .jpeg({ quality: 60 })
    .toBuffer();
}

describe("photo enhancement", () => {
  it("names enhanced copies and their kept originals", () => {
    expect(enh.enhancedName("123-abc.webp")).toBe("123-abc-hd.webp");
    expect(enh.enhancedName("123-abc-hd.webp")).toBeNull();
    expect(enh.targetSize(1280, 960)).toEqual({ width: 2560, height: 1920 });
    expect(enh.targetSize(300, 200)).toEqual({ width: 1200, height: 800 });
  });

  it("covers every pixel with tiles exactly once", () => {
    const grid = enh.tiles(500, 410, 192, 12);
    const seen = new Uint8Array(500 * 410);
    for (const t of grid) {
      expect(t.px).toBeLessThanOrEqual(t.x);
      expect(t.px + t.pw).toBeGreaterThanOrEqual(t.x + t.w);
      for (let y = t.y; y < t.y + t.h; y++)
        for (let x = t.x; x < t.x + t.w; x++) seen[y * 500 + x]++;
    }
    expect(seen.every((v) => v === 1)).toBe(true);
  });

  it("upscales a small photo ×4 across tiles into a sharp WebP", async () => {
    const out = await enh.enhancePhoto(await sample(250, 200));
    expect(out).not.toBeNull();
    const meta = await sharp(out!).metadata();
    expect(meta.format).toBe("webp");
    expect([meta.width, meta.height]).toEqual([1000, 800]);
    // The left/right halves keep their colours: tiles were stitched in place.
    const { data, info } = await sharp(out!).raw().toBuffer({ resolveWithObject: true });
    const at = (x: number, y: number) => data[(y * info.width + x) * info.channels];
    expect(at(100, 400)).toBeLessThan(90);
    expect(at(900, 400)).toBeGreaterThan(150);
  }, 60_000);

  it("leaves photos that are already large", async () => {
    expect(await enh.enhancePhoto(await sample(2100, 300))).toBeNull();
  });
});
