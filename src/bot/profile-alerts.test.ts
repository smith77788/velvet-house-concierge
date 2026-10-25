import { describe, expect, test } from "vitest";
import { CITIES } from "@/lib/cities";
import { alertCityKeyboard } from "./profile-alerts";

describe("new-profile alerts: the city picker", () => {
  test("every city plus «all cities», in the guest's language", () => {
    const data = alertCityKeyboard("en").inline_keyboard.flat();
    expect(data.map((b) => (b as { callback_data: string }).callback_data)).toEqual([
      ...CITIES.map((c) => `alerts:c:${c.slug}`),
      "alerts:c:all",
    ]);
    expect(data.at(-1)!.text).toBe("All cities");
    // Callback data stays under Telegram's 64-byte limit.
    for (const b of data)
      expect((b as { callback_data: string }).callback_data.length).toBeLessThan(64);
  });
});
