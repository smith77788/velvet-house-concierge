import { describe, expect, it } from "vitest";
import {
  USERNAME_CHECK_MAX,
  checkUsernames,
  fragmentState,
  parseUsernames,
  tmeState,
  usernameReport,
} from "./username-check";

describe("username check", () => {
  it("parses a shortlist and caps it", () => {
    expect(parseUsernames("@TrumpCurvesApp, t.me/trumpcurves_ai bad! @trumpcurvesapp")).toEqual([
      "TrumpCurvesApp",
      "trumpcurves_ai",
    ]);
    const many = Array.from({ length: 20 }, (_, i) => `name${i}xx`).join(" ");
    expect(parseUsernames(many)).toHaveLength(USERNAME_CHECK_MAX);
  });

  it("reads t.me and Fragment pages", () => {
    expect(tmeState('<div class="tgme_page"><div class="tgme_page_title"><span>X</span>')).toBe(
      "taken",
    );
    expect(tmeState('<div class="tgme_page"><div class="tgme_page_extra">')).toBe("free");
    expect(tmeState("")).toBe("unknown");
    const badge = (t: string) =>
      `<span class="tm-section-header-status tm-status-avail">${t}</span>`;
    expect(fragmentState(badge("On auction"))).toBe("auction");
    expect(fragmentState(badge("For sale"))).toBe("available");
    expect(fragmentState(badge("Sold"))).toBe("sold");
    expect(fragmentState(badge("Taken"))).toBe("taken");
    expect(fragmentState('<div class="tm-main">nothing</div>')).toBe("none");
  });

  it("checks each name and reports in one message", async () => {
    const fetch = async (url: string) => ({
      ok: !url.includes("broken"),
      text: async () =>
        url.includes("t.me/TakenOne")
          ? '<div class="tgme_page"><div class="tgme_page_title">'
          : '<div class="tgme_page tm-main">',
    });
    const rows = await checkUsernames(["TakenOne", "FreeOne", "brokenname"], { fetch, pauseMs: 0 });
    expect(rows.map((r) => r.tme)).toEqual(["taken", "free", "unknown"]);
    const text = usernameReport(rows);
    expect(text).toContain("❌ @TakenOne: занято");
    expect(text).toContain("✅ @FreeOne: свободно");
  });
});
