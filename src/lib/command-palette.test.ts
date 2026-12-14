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

  it("offers only cities that have a profile once the catalogue is loaded", () => {
    const [first] = PLACEHOLDER_PROFILES;
    const loc = (citySlug: string) => [{ citySlug, primary: true, order: 0 }];
    const inMoscow = [{ ...first, citySlug: "moscow", locations: loc("moscow") }];
    expect(paletteResults("Kazan", inMoscow, "en").some((i) => i.kind === "city")).toBe(false);
    expect(paletteResults("Moscow", inMoscow, "en")[0]).toMatchObject({
      kind: "city",
      slug: "moscow",
    });
    // Drafts do not make a city live.
    const draft = [
      { ...first, citySlug: "kazan", locations: loc("kazan"), status: "draft" as const },
    ];
    expect(
      paletteResults("Kazan", [...inMoscow, ...draft], "en").some((i) => i.kind === "city"),
    ).toBe(false);
  });
});
