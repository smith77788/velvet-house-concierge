import { describe, expect, it } from "vitest";
import { PLACEHOLDER_PROFILES, type ProfileRow } from "./profiles";
import { profileAffinity, recommendFor, similarTo } from "./recommend";

const base = PLACEHOLDER_PROFILES[0];
const P = (over: Partial<ProfileRow> & { id: string }): ProfileRow => ({
  ...base,
  locations: [],
  languages: [],
  interests: [],
  priceGuide: null,
  heightCm: null,
  top: false,
  featured: false,
  travelAvailable: false,
  status: "published",
  availability: "available",
  ...over,
});

describe("profileAffinity", () => {
  it("is 1 for the same id and in [0,1] otherwise", () => {
    const a = P({ id: "a" });
    expect(profileAffinity(a, a)).toBe(1);
    for (const b of PLACEHOLDER_PROFILES) {
      const s = profileAffinity(a, b);
      expect(s).toBeGreaterThanOrEqual(0);
      expect(s).toBeLessThanOrEqual(1);
    }
  });

  it("is symmetric", () => {
    const a = P({ id: "a", citySlug: "moscow", age: 24, languages: ["Английский"] });
    const b = P({ id: "b", citySlug: "moscow", age: 27, languages: ["Английский", "Русский"] });
    expect(profileAffinity(a, b)).toBeCloseTo(profileAffinity(b, a), 10);
  });

  it("rates a close twin far above an opposite profile", () => {
    const seed = P({
      id: "seed",
      citySlug: "moscow",
      age: 24,
      languages: ["Английский"],
      interests: ["йога", "театр"],
      priceGuide: { from: 30000, currency: "RUB", unit: "2h" },
      heightCm: 172,
    });
    const twin = P({
      id: "twin",
      citySlug: "moscow",
      age: 25,
      languages: ["Английский", "Русский"],
      interests: ["йога", "кино"],
      priceGuide: { from: 32000, currency: "RUB", unit: "2h" },
      heightCm: 170,
    });
    const opposite = P({
      id: "opp",
      citySlug: "dubai",
      age: 42,
      languages: ["Арабский"],
      interests: ["гонки"],
      priceGuide: { from: 300000, currency: "RUB", unit: "2h" },
      heightCm: 150,
    });
    expect(profileAffinity(seed, twin)).toBeGreaterThan(profileAffinity(seed, opposite) + 0.3);
  });

  it("treats a missing price as neutral, not a mismatch", () => {
    const a = P({ id: "a", citySlug: "moscow", age: 25 });
    const withPrice = P({
      id: "b",
      citySlug: "moscow",
      age: 25,
      priceGuide: { from: 1, currency: "RUB", unit: "hour" },
    });
    const noPrice = P({ id: "c", citySlug: "moscow", age: 25 });
    // Same everything but one has no price: they must not score wildly apart.
    expect(Math.abs(profileAffinity(a, withPrice) - profileAffinity(a, noPrice))).toBeLessThan(0.2);
  });
});

describe("similarTo", () => {
  const seed = P({ id: "seed", citySlug: "moscow", age: 24, languages: ["Английский"] });
  const list = [
    seed,
    P({ id: "same-city", citySlug: "moscow", age: 25, languages: ["Английский"] }),
    P({ id: "other-city", citySlug: "dubai", age: 44, languages: ["Арабский"] }),
    P({ id: "draft", citySlug: "moscow", status: "draft" }),
  ];

  it("excludes the profile itself and any draft, and ranks the closest first", () => {
    const out = similarTo(list, seed, 5).map((p) => p.id);
    expect(out).not.toContain("seed");
    expect(out).not.toContain("draft");
    expect(out[0]).toBe("same-city");
  });

  it("respects the limit and is deterministic", () => {
    expect(similarTo(list, seed, 1).map((p) => p.id)).toEqual(["same-city"]);
    expect(similarTo(list, seed, 1)).toEqual(similarTo(list, seed, 1));
  });
});

describe("recommendFor", () => {
  const moscowA = P({ id: "ma", citySlug: "moscow", age: 23, languages: ["Английский"] });
  const moscowB = P({ id: "mb", citySlug: "moscow", age: 25, languages: ["Английский"] });
  const dubaiA = P({ id: "da", citySlug: "dubai", age: 40, languages: ["Арабский"] });
  const dubaiB = P({ id: "db", citySlug: "dubai", age: 41, languages: ["Арабский"] });
  const list = [moscowA, moscowB, dubaiA, dubaiB];

  it("returns nothing without a taste signal", () => {
    expect(recommendFor(list, [])).toEqual([]);
    expect(recommendFor(list, ["unknown-id"])).toEqual([]);
  });

  it("leaves the seeds out and recommends what is closest to them", () => {
    const out = recommendFor(list, ["ma"]).map((p) => p.id);
    expect(out).not.toContain("ma");
    expect(out[0]).toBe("mb"); // the other Moscow profile is the closest
  });

  it("weighs the most recent seed more heavily", () => {
    // Seeds are most-recent-first: a fresh Dubai taste should surface Dubai.
    const out = recommendFor([moscowA, dubaiA, dubaiB], ["da", "ma"]).map((p) => p.id);
    expect(out[0]).toBe("db");
  });

  it("diversifies: a near-identical clone yields to an equally relevant but different pick", () => {
    const seed = P({ id: "s", citySlug: "moscow", age: 24, languages: ["Английский"] });
    const c1 = P({
      id: "c1",
      citySlug: "moscow",
      age: 24,
      languages: ["Английский"],
      interests: ["йога"],
    });
    const c2 = P({
      id: "c2",
      citySlug: "moscow",
      age: 24,
      languages: ["Английский"],
      interests: ["йога"],
    }); // clone of c1
    const c3 = P({
      id: "c3",
      citySlug: "moscow",
      age: 24,
      languages: ["Английский"],
      interests: ["кино"],
    });
    // All three are equally relevant to the seed (it has no interests), but c2
    // is a clone of c1; MMR should pick c1 then the different c3, not c1 then c2.
    const out = recommendFor([seed, c1, c2, c3], ["s"], 2).map((p) => p.id);
    expect(out).toEqual(["c1", "c3"]);
  });
});
