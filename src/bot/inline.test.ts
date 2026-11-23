import { existsSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  categoryOf,
  cityOf,
  consoleButtonText,
  parseQuery,
  pickProfiles,
  posterResults,
  sharePhoto,
  type InlineIntent,
} from "./inline";
import type { BrowseCard } from "./browse";
import { TOPIC_CARD_KEYS } from "@/server/topic-card";

// Pure inline-query logic: parsing what a guest types after @bot, choosing
// which profiles to show, and the share-photo URLs. No DB, no Telegram.

describe("inline menu categories", () => {
  it("maps the category word to its section, and leaves filters/cities alone", () => {
    expect(categoryOf("посты")).toBe("posts");
    expect(categoryOf("Реклама")).toBe("posts");
    expect(categoryOf("разделы")).toBe("menu");
    expect(categoryOf("услуги")).toBe("menu");
    expect(categoryOf("анкеты")).toBe("profiles");
    expect(categoryOf("девушки")).toBe("profiles");
    expect(categoryOf("")).toBeNull();
    expect(categoryOf("москва")).toBeNull();
    expect(categoryOf("свободна")).toBeNull();
  });
});

describe("branded promo posters in inline", () => {
  const x = { bot: "trump_curves_bot", app: "https://app.example", ref: "r1", lang: "ru" as const };

  it("offers a poster per channel post as a photo message with its static picture and buttons", () => {
    const out = posterResults(x);
    expect(out.length).toBeGreaterThanOrEqual(5);
    for (const r of out) {
      const a = r as unknown as {
        type: string;
        id: string;
        photo_url: string;
        thumbnail_url: string;
        title?: string;
        caption?: string;
        reply_markup?: { inline_keyboard: { url?: string }[][] };
      };
      expect(a.type).toBe("photo");
      expect(a.id).toMatch(/^poster:/);
      expect(a.photo_url).toMatch(/^https:\/\/app\.example\/promo\/[a-z]+\.jpg(\?|$)/);
      expect(a.thumbnail_url).toMatch(/\/promo\/[a-z]+-t\.jpg(\?|$)/);
      // A readable row in the inline list, and the selling copy as the caption.
      expect(a.title).toBeTruthy();
      expect(a.caption).toContain("18+");
      expect(a.caption!.length).toBeLessThanOrEqual(1024);
      // Never a model's catalogue photo (no ?p=<profile id>).
      expect(a.photo_url).not.toContain("?p=");
      // Every call-to-action is a URL into the bot (inline can't carry web_app).
      const urls = (a.reply_markup?.inline_keyboard ?? []).flat().map((b) => b.url);
      expect(urls.length).toBeGreaterThan(0);
      for (const u of urls) expect(u).toMatch(/^https:\/\/t\.me\/trump_curves_bot/);
    }
  });

  it("has a rendered picture and thumbnail on disk for every poster (ru/en/ar)", () => {
    for (const lang of ["ru", "en", "ar"] as const) {
      const dir = lang === "ru" ? "" : `${lang}/`;
      for (const r of posterResults({ ...x, lang })) {
        const key = r.id.replace("poster:", "");
        for (const f of [`${key}.jpg`, `${key}-t.jpg`])
          expect(
            existsSync(new URL(`../../public/promo/${dir}${f}`, import.meta.url)),
            `${dir}${f}`,
          ).toBe(true);
      }
    }
  });

  it("has a rendered picture for every system card", () => {
    for (const topic of TOPIC_CARD_KEYS)
      expect(
        existsSync(new URL(`../../public/promo/card/${topic}.jpg`, import.meta.url)),
        topic,
      ).toBe(true);
  });

  it("localises posters for en/ar and stays empty without a host", () => {
    expect(posterResults({ ...x, app: "" })).toEqual([]);
    // English and Arabic are served from their own image folder with localised
    // titles/captions.
    for (const lang of ["en", "ar"] as const) {
      const res = posterResults({ ...x, lang });
      expect(res.length).toBeGreaterThan(0);
      for (const r of res) {
        expect(r.type).toBe("photo");
        if (r.type !== "photo" || !("photo_url" in r)) continue;
        expect(r.photo_url).toContain(`/promo/${lang}/`);
      }
    }
  });
});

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
  photos: [cover],
});

const base: InlineIntent = {
  city: null,
  free: false,
  top: false,
  fresh: false,
  topic: null,
  langs: [],
  travel: false,
  ageMin: null,
  ageMax: null,
  tall: false,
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

  it("reads a spoken language, in several tongues", () => {
    expect(parseQuery("английский").langs).toEqual(["Английский"]);
    expect(parseQuery("english").langs).toEqual(["Английский"]);
    expect(parseQuery("арабский французский").langs).toEqual(["Арабский", "Французский"]);
  });

  it("reads a travel and a height wish", () => {
    expect(parseQuery("готова на выезд").travel).toBe(true);
    expect(parseQuery("ready to travel").travel).toBe(true);
    expect(parseQuery("высокая").tall).toBe(true);
  });

  it("reads an age bound: до / от / за / range / «лет»", () => {
    expect(parseQuery("до 30")).toMatchObject({ ageMax: 30, ageMin: null });
    expect(parseQuery("от 25")).toMatchObject({ ageMin: 25, ageMax: null });
    expect(parseQuery("за 35")).toMatchObject({ ageMin: 35 });
    expect(parseQuery("25-30")).toMatchObject({ ageMin: 25, ageMax: 30 });
    expect(parseQuery("28 лет")).toMatchObject({ ageMin: 26, ageMax: 30 });
  });

  it("combines a city with language, age and availability", () => {
    const i = parseQuery("москва английский до 30 свободна");
    expect(i.city).toBe("moscow");
    expect(i.langs).toEqual(["Английский"]);
    expect(i.ageMax).toBe(30);
    expect(i.free).toBe(true);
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

  it("filters by language, age, height and travel", () => {
    const rich = [
      card({ id: "en", name: "Аня", languages: ["Английский"], age: 24, height_cm: 178 }),
      card({ id: "ru", name: "Оля", languages: ["Русский"], age: 40, height_cm: 160 }),
      card({ id: "tr", name: "Ира", languages: ["Английский"], age: 29, travel_available: true }),
    ];
    expect(pickProfiles(rich, { ...base, langs: ["Английский"] }).map((c) => c.profile.id)).toEqual(
      ["en", "tr"],
    );
    expect(
      pickProfiles(rich, { ...base, ageMax: 30 })
        .map((c) => c.profile.id)
        .sort(),
    ).toEqual(["en", "tr"]);
    expect(pickProfiles(rich, { ...base, tall: true }).map((c) => c.profile.id)).toEqual(["en"]);
    expect(pickProfiles(rich, { ...base, travel: true }).map((c) => c.profile.id)).toEqual(["tr"]);
  });

  it("free text also matches interests and details, not just the name", () => {
    const deck2 = [
      card({ id: "yoga", name: "Лена", interests: ["Йога", "театр"] }),
      card({ id: "other", name: "Маша", interests: ["кино"] }),
    ];
    expect(pickProfiles(deck2, { ...base, name: "йога" }).map((c) => c.profile.id)).toEqual([
      "yoga",
    ]);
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
  it("routes an external non-JPEG cover through the server re-encoder", () => {
    const pic = sharePhoto(card({ id: "def" }, "https://cdn/x.png"), "https://app.example");
    expect(pic?.photo).toMatch(/^https:\/\/app\.example\/share\/p\/def\.jpg\?v=/);
  });
  it("returns null without an app to host the render", () => {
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

describe("visual catalogue (Mini App /send)", () => {
  it("lists only posts that exist and parses «#<id>» picks", async () => {
    const { SHARE_POSTS, pickedId, pickQuery } = await import("@/lib/share-menu");
    const { CHANNEL_POSTS } = await import("./channel-posts");
    const keys = new Set(CHANNEL_POSTS.map((p) => p.key));
    for (const p of SHARE_POSTS) expect(keys.has(p.key)).toBe(true);
    expect(pickedId(pickQuery("poster:today"))).toBe("poster:today");
    expect(pickedId("#p:0f8f3c1e-1111-4222-8333-444455556666")).toBe(
      "p:0f8f3c1e-1111-4222-8333-444455556666",
    );
    expect(pickedId("посты")).toBeNull();
    expect(pickedId("# drop table")).toBeNull();
  });
});

describe("catalogue collections", () => {
  it("offers only collections the bot can answer", async () => {
    const { SHARE_SLICES } = await import("@/lib/share-menu");
    // The bot's filterCards ids: free, fresh, top, travel.
    for (const s of SHARE_SLICES)
      expect(["qf:free", "qf:fresh", "qf:top", "qf:travel"]).toContain(s.id);
    const free = SHARE_SLICES.find((s) => s.id === "qf:free")!;
    expect(
      free.match({
        availability: "available",
        top: false,
        featured: false,
        travelAvailable: false,
      }),
    ).toBe(true);
    expect(
      free.match({ availability: "limited", top: false, featured: false, travelAvailable: false }),
    ).toBe(false);
  });
});
