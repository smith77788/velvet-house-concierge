import { describe, expect, it } from "vitest";
import { lastLinesWithin } from "./model-chat-delivery";

describe("lastLinesWithin", () => {
  it("keeps only whole newest lines, so no tag or entity is cut in half", () => {
    const lines = Array.from({ length: 15 }, (_, i) => `<b>Вы:</b> ${"&amp;".repeat(50)} ${i}`);
    const body = lastLinesWithin(lines, 3000);
    expect(body.length).toBeLessThanOrEqual(3000);
    expect(body.split("\n").every((line) => line.startsWith("<b>Вы:</b> "))).toBe(true);
    expect(body.endsWith(" 14")).toBe(true);
  });

  it("returns everything when it fits, and nothing for no lines", () => {
    expect(lastLinesWithin(["a", "b"], 3000)).toBe("a\nb");
    expect(lastLinesWithin([], 3000)).toBe("");
  });
});
