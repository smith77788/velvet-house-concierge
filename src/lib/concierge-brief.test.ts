import { describe, expect, it } from "vitest";
import { hasConciergeBrief, normalizeConciergeBrief } from "./concierge-brief";

describe("concierge brief", () => {
  it("keeps only structured matching context and de-duplicates services", () => {
    expect(
      normalizeConciergeBrief({
        city: " dubai ",
        date: "2026-10-20",
        budget: " up to 700$ ",
        services: ["social-companionship", "social-companionship"],
        locale: "en",
      }),
    ).toEqual({
      city: "dubai",
      date: "2026-10-20",
      budget: "up to 700$",
      services: ["social-companionship"],
      locale: "en",
    });
  });

  it("rejects unknown fields and recognises an empty brief", () => {
    expect(normalizeConciergeBrief({ city: "dubai", contact: "@guest" })).toBeNull();
    expect(hasConciergeBrief(normalizeConciergeBrief({ services: [] }))).toBe(false);
    expect(hasConciergeBrief(normalizeConciergeBrief({ city: "dubai" }))).toBe(true);
  });
});
