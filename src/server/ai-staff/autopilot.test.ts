import { describe, expect, it } from "vitest";
import { parseRecent, pushRecent, slotAt, slotClaimKey, slotToPrepare } from "./autopilot";

describe("ai content autopilot slots", () => {
  it("converts Moscow time to UTC", () => {
    expect(slotAt("2026-11-24", "13:00").toISOString()).toBe("2026-11-24T10:00:00.000Z");
    expect(slotAt("2026-11-24", "00:30").toISOString()).toBe("2026-11-23T21:30:00.000Z");
  });

  it("prepares a draft up to 3h ahead and an auto post up to 1h ahead", () => {
    const times = ["13:00", "20:30"];
    const at = (iso: string) => new Date(iso);
    // 10:30 МСК: 2.5h before 13:00.
    expect(slotToPrepare(at("2026-11-24T07:30:00Z"), times, "draft")?.time).toBe("13:00");
    expect(slotToPrepare(at("2026-11-24T07:30:00Z"), times, "auto")).toBeNull();
    // 12:30 МСК: both modes.
    expect(slotToPrepare(at("2026-11-24T09:30:00Z"), times, "auto")?.day).toBe("2026-11-24");
    // 12:55 МСК: too late (less than 10 min).
    expect(slotToPrepare(at("2026-11-24T09:55:00Z"), times, "auto")).toBeNull();
    expect(slotToPrepare(at("2026-11-24T09:30:00Z"), times, "off")).toBeNull();
  });

  it("prepares an early-morning slot the evening before", () => {
    const s = slotToPrepare(new Date("2026-11-24T20:30:00Z"), ["00:30"], "draft");
    expect(s?.day).toBe("2026-11-25");
    expect(s?.at.toISOString()).toBe("2026-11-24T21:30:00.000Z");
  });

  it("claims slots by time and remembers recent posts", () => {
    expect(slotClaimKey("20:30")).toBe("ai_staff_slot_2030");
    expect(parseRecent("garbage")).toEqual({ rubrics: [], headlines: [] });
    const r = pushRecent(pushRecent(parseRecent(undefined), "how", "A"), "catalog", "B");
    expect(r.rubrics).toEqual(["catalog", "how"]);
    expect(parseRecent(JSON.stringify(pushRecent(r, "how", "C"))).rubrics).toEqual([
      "how",
      "catalog",
    ]);
  });
});

describe("guest hours and defaults", async () => {
  const { inHours, parseAiStaffSettings, parseGuestHours } = await import("./settings");
  it("writes to guests around the clock by default", () => {
    const s = parseAiStaffSettings({});
    expect(s.guestHours).toEqual([0, 24]);
    expect(inHours(3, s.guestHours)).toBe(true);
    expect(s.postTimes).toEqual(["01:00", "13:00", "19:00", "22:30"]);
    expect(s.reportTime).toBe("18:00");
    expect(parseAiStaffSettings({ ai_staff_report_time: "0" }).reportTime).toBe("");
  });
  it("limits hours across midnight", () => {
    const h = parseGuestHours("18-05");
    expect(inHours(23, h)).toBe(true);
    expect(inHours(4, h)).toBe(true);
    expect(inHours(12, h)).toBe(false);
    expect(parseGuestHours("junk")).toEqual([0, 24]);
  });
});

describe("cashier QR code", async () => {
  const { hasPayment, parseAiStaffSettings } = await import("./settings");
  it("counts a QR code alone as payment details", () => {
    expect(hasPayment(parseAiStaffSettings({}))).toBe(false);
    expect(hasPayment(parseAiStaffSettings({ ai_staff_pay_qr: "AgACAgIAAxk" }))).toBe(true);
    expect(parseAiStaffSettings({ ai_staff_pay_qr: "AgACAgIAAxk" }).payQr).toBe("AgACAgIAAxk");
  });
});
