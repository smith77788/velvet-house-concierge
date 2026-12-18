import { describe, expect, it } from "vitest";
import { promises as fs } from "node:fs";
import path from "node:path";
import { loadSharp } from "./uploads";
import {
  PROMO_CARD_KEYS,
  photoPoster,
  posterText,
  promoCardJpeg,
  servePromoCard,
} from "./promo-card";

// Set PROMO_OUT=/some/dir to also drop the posters there for a human to eyeball.
const OUT = process.env.PROMO_OUT;

describe("promo posters", () => {
  it("offers a rich set of posters", () => {
    expect(PROMO_CARD_KEYS).toEqual(
      expect.arrayContaining([
        "girls",
        "premium",
        "evening",
        "privacy",
        "today",
        "elite",
        "travel",
        "verified",
        "concierge",
        "gift",
        "vip",
      ]),
    );
    expect(PROMO_CARD_KEYS.length).toBeGreaterThanOrEqual(11);
  });

  // Give each render its own unchanged timeout instead of sharing one
  // across all cold JPEG renders on a loaded CI runner.
  it.each(PROMO_CARD_KEYS)("renders %s as a real JPEG with the logo composited in", async (key) => {
    const jpg = await promoCardJpeg(key);
    expect(jpg, key).toBeInstanceOf(Buffer);
    // JPEG magic bytes, and a size that can only mean a real raster (not an
    // empty/stub buffer) — the logo composite alone is tens of KB.
    expect(jpg![0], key).toBe(0xff);
    expect(jpg![1], key).toBe(0xd8);
    expect(jpg!.length, key).toBeGreaterThan(20_000);
    if (OUT) {
      await fs.mkdir(OUT, { recursive: true });
      await fs.writeFile(path.join(OUT, `${key}.jpg`), jpg!);
    }
  });

  it("brands a photo with a transparent gold mark and quiet footer", async () => {
    const sharp = await loadSharp();
    if (!sharp) return; // sharp unavailable in this environment
    // A stand-in "photo": a plain JPEG. The overlay must still produce a poster.
    const photo = await sharp({
      create: { width: 900, height: 1200, channels: 3, background: { r: 60, g: 40, b: 20 } },
    })
      .jpeg()
      .toBuffer();
    const jpg = await photoPoster(photo);
    expect(jpg).toBeInstanceOf(Buffer);
    expect(jpg![0]).toBe(0xff);
    expect(jpg![1]).toBe(0xd8);
    expect(jpg!.length).toBeGreaterThan(2_000);
    if (OUT) {
      await fs.mkdir(OUT, { recursive: true });
      await fs.writeFile(path.join(OUT, "photo-poster.jpg"), jpg!);
    }
  });

  it("exposes headline/sub/accent per poster, null for unknown", () => {
    expect(posterText("premium")?.headline).toBe("ЗАКРЫТЫЙ КАТАЛОГ");
    expect(posterText("premium")?.sub.length).toBeGreaterThan(0);
    expect(posterText("nope")).toBeNull();
  });

  it("serves a known poster and 404s an unknown one", async () => {
    const ok = await servePromoCard("/share/promo/girls.jpg");
    expect(ok.status).toBe(200);
    expect(ok.headers.get("content-type")).toBe("image/jpeg");
    expect((await servePromoCard("/share/promo/nope.jpg")).status).toBe(404);
    expect((await servePromoCard("/share/promo/girls.png")).status).toBe(404);
  });
});
