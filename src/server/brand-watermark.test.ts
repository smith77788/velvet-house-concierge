import { describe, expect, it } from "vitest";
import sharp from "sharp";
import { renderBrandWatermark } from "./brand-watermark.mjs";
import { BRAND_MARK_HQ_PNG_BASE64 } from "./brand-mark-hq.data";

describe("brand watermark compositing", () => {
  it.each([0.36, 0.4])("preserves RGB when applying opacity %s after resizing", async (opacity) => {
    const source = await sharp({
      create: {
        width: 20,
        height: 20,
        channels: 4,
        background: { r: 180, g: 130, b: 60, alpha: 1 },
      },
    })
      .png()
      .toBuffer();
    const mark = await renderBrandWatermark(sharp, source, 40, opacity);
    const pixel = await sharp(mark)
      .extract({ left: 20, top: 20, width: 1, height: 1 })
      .raw()
      .toBuffer();
    expect([...pixel]).toEqual([180, 130, 60, Math.round(255 * opacity)]);
    // Verify what the viewer sees, including light and dark photographs.
    for (const background of [0, 128, 255]) {
      const blended = await sharp(mark)
        .flatten({ background: { r: background, g: background, b: background } })
        .extract({ left: 20, top: 20, width: 1, height: 1 })
        .raw()
        .toBuffer();
      for (let c = 0; c < 3; c++)
        expect(
          Math.abs(blended[c] - ((pixel[c] * pixel[3]) / 255 + background * (1 - pixel[3] / 255))),
        ).toBeLessThanOrEqual(1);
    }
  });

  it("removes faint glow without turning the remaining alpha into a hard cutoff", async () => {
    const source = await sharp(
      Buffer.from([200, 160, 80, 50, 200, 160, 80, 160, 200, 160, 80, 255]),
      {
        raw: { width: 3, height: 1, channels: 4 },
      },
    )
      .png()
      .toBuffer();
    const mark = await renderBrandWatermark(sharp, source, 3, 0.4);
    const data = await sharp(mark).raw().toBuffer();
    expect(data[3]).toBe(0);
    expect(data[7]).toBeGreaterThan(0);
    expect(data[7]).toBeLessThan(data[11]);
    expect(data[11]).toBe(102);
  });

  it.each([240, 972])("keeps the actual brand mark transparent at width %s", async (width) => {
    const source = Buffer.from(BRAND_MARK_HQ_PNG_BASE64, "base64");
    const mark = await renderBrandWatermark(sharp, source, width, 0.4);
    const { data, info } = await sharp(mark).raw().toBuffer({ resolveWithObject: true });
    let maxAlpha = 0;
    for (let i = 3; i < data.length; i += 4) maxAlpha = Math.max(maxAlpha, data[i]);
    expect(maxAlpha).toBe(102);
    expect(info.width).toBe(width);
    // The top corners and the space below the tip are outside the gold strokes.
    expect(data[3]).toBe(0);
    expect(
      data[(Math.round(info.height * 0.15) * info.width + Math.floor(width / 2)) * 4 + 3],
    ).toBe(0);
  });
});
