import { describe, expect, it } from "vitest";
import { GST, MSK, isNight, localHour, quietBody } from "./quiet";

describe("quiet notifications", () => {
  it("reads the hour in the person's zone", () => {
    const at = new Date("2026-10-21T20:30:00Z");
    expect(localHour(at, MSK)).toBe(23);
    expect(localHour(at, GST)).toBe(0);
    expect(localHour(new Date("2026-10-21T00:10:00Z"), -60)).toBe(23);
  });

  it("night is 23:00 to 09:00", () => {
    expect(isNight(new Date("2026-10-21T19:59:00Z"), MSK)).toBe(false);
    expect(isNight(new Date("2026-10-21T20:00:00Z"), MSK)).toBe(true);
    expect(isNight(new Date("2026-10-22T05:59:00Z"), MSK)).toBe(true);
    expect(isNight(new Date("2026-10-22T06:00:00Z"), MSK)).toBe(false);
  });

  it("leaves bodies alone for people who did not ask and for non-send methods", () => {
    const body = { chat_id: 12345, text: "hi" };
    expect(quietBody("sendMessage", body)).toBe(body);
    expect(quietBody("editMessageText", body)).toBe(body);
    expect(quietBody("sendMessage", { chat_id: -100, text: "group" })).toEqual({
      chat_id: -100,
      text: "group",
    });
  });
});
