import { describe, expect, it } from "vitest";
import { actionOfEmoji, packNameFor, signSvg } from "./signs";

describe("personal sign language", () => {
  it("normalises Telegram emoji variants into actions", () => {
    expect(actionOfEmoji("✋")).toBe("stop");
    expect(actionOfEmoji("✋️")).toBe("stop");
    expect(actionOfEmoji("😀")).toBeNull();
  });

  it("keeps generated pack names opaque and valid", () => {
    const name = packNameFor(5200, "trump_curves_bot");
    expect(name).toMatch(/^p[0-9a-f]{12}_by_trump_curves_bot$/);
    expect(name).not.toContain("5200");
  });

  it("draws the sticker as a self-contained SVG without native modules", () => {
    const svg = signSvg(5200, "status");
    expect(svg).toContain("<svg");
    expect(svg).toContain("stroke-dasharray");
    expect(svg).toContain('width="512"');
  });
});
