import { describe, expect, it } from "vitest";
import { cityShareImage } from "./share-image";
import { PLACEHOLDER_PROFILES, type ProfileRow } from "./profiles";
import { seo } from "./site";

const base = PLACEHOLDER_PROFILES[0];
const row = (o: Partial<ProfileRow>): ProfileRow => ({
  ...base,
  id: "00000000-0000-4000-8000-000000000001",
  citySlug: "dubai",
  locations: [],
  status: "published",
  top: false,
  featured: false,
  closed: false,
  heroImageUrl: "/uploads/a.jpg",
  ...o,
});

describe("city share image", () => {
  it("uses a real open-catalogue photo from the city, Top first", () => {
    const list = [
      row({ id: "00000000-0000-4000-8000-00000000000a", heroImageUrl: "/uploads/plain.jpg" }),
      row({
        id: "00000000-0000-4000-8000-00000000000b",
        heroImageUrl: "/uploads/top.jpg",
        top: true,
      }),
    ];
    expect(cityShareImage(list, "dubai")).toContain("top");
  });

  it("never uses closed, draft, photo-less, demo or other-city profiles", () => {
    const list = [
      row({ closed: true }),
      row({ status: "draft" }),
      row({ heroImageUrl: null }),
      row({ citySlug: "moscow" }),
      { ...base, citySlug: "dubai" },
    ];
    expect(cityShareImage(list, "dubai")).toBeUndefined();
    expect(cityShareImage(undefined, "dubai")).toBeUndefined();
  });

  it("states the 1200×630 size only for the brand card", () => {
    const has = (m: ReturnType<typeof seo>) =>
      m.meta.some((t) => "property" in t && t.property === "og:image:width");
    expect(has(seo({ title: "x", description: "y", path: "/", locale: "ru" }))).toBe(true);
    expect(
      has(seo({ title: "x", description: "y", path: "/", locale: "ru", image: "https://a/b.jpg" })),
    ).toBe(false);
  });
});
