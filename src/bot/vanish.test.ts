import { describe, expect, it } from "vitest";
import { vanishKeyboard, vanishLabel, vanishText } from "./vanish";
import { consoleButtonText } from "./inline";

describe("vanishing chat screen", () => {
  it("shows the state, and erase/off only while on", () => {
    expect(vanishText("ru", 0, 0)).toContain("выключен");
    expect(vanishText("ru", 360, 4)).toContain("через 6 часов");
    expect(vanishText("ru", 360, 4)).toContain("Ждут удаления: 4");
    const off = vanishKeyboard("en", 0)
      .inline_keyboard.flat()
      .map((b) => b.text);
    expect(off).toEqual(["1 hour", "6 hours", "24 hours"]);
    const on = vanishKeyboard("en", 60)
      .inline_keyboard.flat()
      .map((b) => b.text);
    expect(on).toEqual(["✓ 1 hour", "6 hours", "24 hours", "🧹 Erase now", "Turn off"]);
    expect(vanishLabel("ar", 0)).toBeNull();
    expect(vanishLabel("ru", 1440)).toBe("24 часа");
  });
});

describe("private inline console", () => {
  it("names the request status, or the room when there is none", () => {
    expect(consoleButtonText("ru", "in_progress", false)).toBe("🔒 Ваш запрос: в работе · открыть");
    expect(consoleButtonText("en", null, true)).toBe("🫥 🔒 My private room");
  });
});
