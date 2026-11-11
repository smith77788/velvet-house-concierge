import { describe, expect, it } from "vitest";
import {
  cityOf,
  consoleButtonText,
  parseQuery,
  pickProfiles,
  sharePhoto,
  type InlineIntent,
} from "./inline";
import type { BrowseCard } from "./browse";

// Pure inline-query logic: parsing what a guest types after @bot, choosing
// which profiles to show, and the share-photo URLs. No DB, no Telegram.

const profile = (over: Partial<BrowseCard["profile"]> = {}): BrowseCard["profile"] =>
  ({
    id: over.id ?? "11111111-1111-1111-1111-111111111111",
    name: over.name ?? "Алиса",
    age: 24,
    city_slug: over.city_slug ?? "moscow",
    availability: over.availability ?? "available",
    featured: over.featured ?? false,
    short_intro: "",
    created_at: over.created_at ?? "2026-01-01T00:00:00Z",
    top_until: over.top_until ?? null,
    locations: over.locations,
    ...over,
  }) as BrowseCard["profile"];

const card = (over: Partial<BrowseCard["profile"]> = {}, cover = "a.webp"): BrowseCard => ({
  profile: profile(over),
  cover,
});

const base: InlineIntent = {
  city: null,
  free: false,
  top: false,
  fresh: false,
  topic: null,
  name: "",
};

describe("parseQuery", () => {
  it("reads a city, even in a Russian case ending", () => {
    expect(parseQuery("москва").city).toBe("moscow");
    expect(parseQuery("в москве свободна").city).toBe("moscow");
    expect(parseQuery("в москве свободна").free).toBe(true);
  });

  it("reads the free / top / new flags in several languages", () => {
    expect(parseQuery("свободные сегодня").free).toBe(true);
    expect(parseQuery("available now").free).toBe(true);
    expect(parseQuery("топ").top).toBe(true);
    expect(parseQuery("новые анкеты").fresh).toBe(true);
  });

  it("maps keywords to a topic", () => {
    expect(parseQuery("подарок другу").topic).toBe("gift");
    expect(parseQuery("закрытый каталог").topic).toBe("premium");
    expect(parseQuery("рекомендация").topic).toBe("recommend");
    expect(parseQuery("гарантии").topic).toBe("guarantee");
    expect(parseQuery("услуги").topic).toBe("services");
  });

  it("keeps an unknown word as a name to search", () => {
    const i = parseQuery("Кристина");
    expect(i.name).toBe("кристина");
    expect(i.city).toBeNull();
    expect(i.topic).toBeNull();
  });

  it("is empty for a blank query", () => {
    expect(parseQuery("   ")).toEqual(base);
  });
});

describe("cityOf", () => {
  it("matches a slug, a name and a stemmed case form", () => {
    expect(cityOf("moscow")).toBe("moscow");
    expect(cityOf("Москва")).toBe("moscow");
    expect(cityOf("москве")).toBe("moscow");
  });
  it("rejects a too-short or unknown word", () => {
    expect(cityOf("мо")).toBeNull();
    expect(cityOf("зурбаган")).toBeNull();
  });
});

describe("pickProfiles", () => {
  const deck = [
    card({ id: "p-busy", name: "Бьянка", availability: "unavailable" }),
    card({ id: "p-free", name: "Вера", availability: "available" }),
    card({
      id: "p-top",
      name: "Галя",
      availability: "limited",
      top_until: "2999-01-01T00:00:00Z",
    }),
  ];

  it("ranks a top profile first, then the available one, the busy one last", () => {
    const got = pickProfiles(deck, base).map((c) => c.profile.id);
    expect(got).toEqual(["p-top", "p-free", "p-busy"]);
  });

  it("filters by the free flag", () => {
    const got = pickProfiles(deck, { ...base, free: true }).map((c) => c.profile.id);
    expect(got).toEqual(["p-free"]);
  });

  it("filters by the top flag", () => {
    const got = pickProfiles(deck, { ...base, top: true }).map((c) => c.profile.id);
    expect(got).toEqual(["p-top"]);
  });

  it("searches names", () => {
    const got = pickProfiles(deck, { ...base, name: "вер" }).map((c) => c.profile.name);
    expect(got).toEqual(["Вера"]);
  });
});

describe("sharePhoto", () => {
  it("builds a JPEG route for a stored WebP cover", () => {
    const pic = sharePhoto(card({ id: "abc" }, "123.webp"), "https://app.example");
    expect(pic?.photo).toMatch(/^https:\/\/app\.example\/share\/p\/abc\.jpg\?v=/);
    expect(pic?.thumb).toMatch(/s=t/);
  });
  it("passes an https JPEG cover straight through", () => {
    const pic = sharePhoto(card({}, "https://cdn/x.jpg"), "https://app.example");
    expect(pic?.photo).toBe("https://cdn/x.jpg");
  });
  it("skips a non-JPEG external cover and a missing app", () => {
    expect(sharePhoto(card({}, "https://cdn/x.png"), "https://app.example")).toBeNull();
    expect(sharePhoto(card({}, "1.webp"), "")).toBeNull();
  });
});

describe("consoleButtonText", () => {
  it("shows the request status when there is one, else the room", () => {
    expect(consoleButtonText("ru", "done", false)).toContain("состоялся");
    expect(consoleButtonText("ru", null, false)).toContain("кабинет");
    expect(consoleButtonText("ru", null, true).startsWith("🫥")).toBe(true);
  });
});
