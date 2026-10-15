import { describe, expect, it } from "vitest";
import { paletteResults, PALETTE_PAGES } from "./command-palette";
import { PLACEHOLDER_PROFILES } from "./profiles";

describe("command palette", () => {
  it("lists main pages for an empty query", () => {
    const items = paletteResults("", [], "ru");
    expect(items[0]).toMatchObject({ kind: "page", to: PALETTE_PAGES[0].to, label: "Каталог" });
  });

  it("puts recently opened profiles first for an empty query", () => {
    const [, second] = PLACEHOLDER_PROFILES;
    const items = paletteResults("", PLACEHOLDER_PROFILES, "en", 8, [second.id, "gone"]);
    expect(items[0]).toMatchObject({ kind: "profile", id: second.id });
    expect(items[1].kind).toBe("page");
  });

  it("finds cities in any language and pages by keyword", () => {
    expect(paletteResults("Dubai", [], "ru")[0]).toMatchObject({
      kind: "city",
      slug: "dubai",
      label: "Дубай",
    });
    expect(paletteResults("заявка", [], "ru")[0]).toMatchObject({ kind: "page", to: "/contact" });
  });

  it("finds profiles by name and never lists drafts", () => {
    const [first] = PLACEHOLDER_PROFILES;
    const found = paletteResults(first.name, PLACEHOLDER_PROFILES, "en");
    expect(found.some((i) => i.kind === "profile" && i.id === first.id)).toBe(true);
    const drafts = PLACEHOLDER_PROFILES.map((p) => ({ ...p, status: "draft" as const }));
    expect(paletteResults(first.name, drafts, "en").some((i) => i.kind === "profile")).toBe(false);
  });
});
