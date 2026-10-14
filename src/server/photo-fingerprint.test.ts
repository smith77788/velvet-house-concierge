import { describe, expect, it } from "vitest";
import sharp from "sharp";
import { fingerprintDistance, photoFingerprint } from "./photo-fingerprint";

async function sample(quality = 90): Promise<Buffer> {
  return sharp({
    create: { width: 96, height: 128, channels: 3, background: { r: 145, g: 64, b: 92 } },
  })
    .composite([{ input: Buffer.from([255, 255, 255]), tile: true, blend: "screen" }])
    .jpeg({ quality })
    .toBuffer();
}

describe("photo fingerprints", () => {
  it("returns a stable 64-bit fingerprint for a photo", async () => {
    const hash = await photoFingerprint(await sample());
    expect(hash).toMatch(/^[0-9a-f]{16}$/);
    expect(fingerprintDistance(hash!, hash!)).toBe(0);
  });

  it("keeps a lightly recompressed copy close enough for a moderation warning", async () => {
    const original = await photoFingerprint(await sample(95));
    const copy = await photoFingerprint(await sample(55));
    expect(original).not.toBeNull();
    expect(copy).not.toBeNull();
    expect(fingerprintDistance(original!, copy!)).toBeLessThanOrEqual(10);
  });
});

