import { describe, expect, it } from "vitest";
import { PLACEHOLDER_PROFILES, type ProfileRow } from "./profiles";
import { hasRecommendationSignals, rankProfiles } from "./recommendations";

const profile = (id: string, patch: Partial<ProfileRow>): ProfileRow => {
  const result = {
    ...PLACEHOLDER_PROFILES[0],
    id,
    name: id,
    ...patch,
  };
  // Keep the legacy citySlug and the normalized multi-city field aligned in
  // fixtures unless a test explicitly supplies a multi-city location list.
  if (!Object.prototype.hasOwnProperty.call(patch, "locations")) {
    result.locations = [{ citySlug: result.citySlug, primary: true, order: 0 }];
  }
  return result;
};

describe("rankProfiles taste from recently viewed", () => {
  it("lifts a profile close to what the guest just viewed, with a taste reason", () => {
    const viewed = profile("viewed", {
      citySlug: "moscow",
      age: 24,
      languages: ["Английский"],
      interests: ["йога"],
    });
    const twin = profile("twin", {
      citySlug: "moscow",
      age: 25,
      languages: ["Английский"],
      interests: ["йога"],
      availability: "available",
    });
    const stranger = profile("stranger", {
      citySlug: "dubai",
      age: 43,
      languages: ["Арабский"],
      interests: ["гонки"],
      availability: "available",
    });
    const ranked = rankProfiles([stranger, twin], { viewedProfiles: [viewed] });
    expect(ranked[0].profile.id).toBe("twin");
    expect(ranked.find((r) => r.profile.id === "twin")!.reasons).toContain("taste");
    expect(ranked.find((r) => r.profile.id === "stranger")!.reasons).not.toContain("taste");
  });

  it("recently viewed alone is a personal signal", () => {
    expect(hasRecommendationSignals({ viewedProfiles: [profile("v", {})] })).toBe(true);
  });
});

describe("rankProfiles", () => {
  it("uses city and request history before the stable catalogue order", () => {
    const list = [
      profile("other", { citySlug: "dubai", availability: "available" }),
      profile("local", { citySlug: "moscow", availability: "limited" }),
    ];

    const [first, second] = rankProfiles(list, {
      city: "Москва",
      history: [{ city: "Москва", profileName: "local" }],
    });

    expect(first.profile.id).toBe("local");
    expect(first.reasons).toEqual(expect.arrayContaining(["city", "history"]));
    expect(second.profile.id).toBe("other");
  });

  it("learns taste from saved profiles without exposing the saved data", () => {
    const saved = profile("saved", {
      citySlug: "saint-petersburg",
      languages: ["Русский", "Итальянский"],
      interests: ["Театр"],
    });
    const candidate = profile("candidate", {
      citySlug: "saint-petersburg",
      languages: ["Итальянский"],
      interests: ["Театр"],
    });
    const unrelated = profile("unrelated", {
      citySlug: "dubai",
      languages: ["Арабский"],
      interests: ["Автомобили"],
    });

    const [first] = rankProfiles([unrelated, candidate], { favoriteProfiles: [saved] });
    expect(first.profile.id).toBe("candidate");
    expect(first.reasons).toContain("saved");
  });

  it("prefers currently available profiles when other signals are equal", () => {
    const unavailable = profile("unavailable", { availability: "unavailable" });
    const available = profile("available", { availability: "available" });
    expect(rankProfiles([unavailable, available])[0].profile.id).toBe("available");
  });

  it("keeps ties deterministic and reports whether personalization is possible", () => {
    const list = [profile("first", {}), profile("second", {})];
    expect(rankProfiles(list).map((item) => item.profile.id)).toEqual(["first", "second"]);
    expect(hasRecommendationSignals({})).toBe(false);
    expect(hasRecommendationSignals({ history: [{ city: "Дубай" }] })).toBe(true);
  });

  it("matches a secondary city and explains the Dubai/Abu Dhabi choice", () => {
    const multiCity = profile("multi-city", {
      citySlug: "dubai",
      locations: [
        { citySlug: "dubai", primary: true, order: 0 },
        { citySlug: "abu-dhabi", primary: false, order: 1 },
      ],
    });
    const [result] = rankProfiles([multiCity], { city: "Абу-Даби", locale: "ru" });
    expect(result.reasons).toContain("city");
    expect(result.explanation).toBe("Подходит по выбранному городу");

    const nearby = rankProfiles([profile("dubai", { citySlug: "dubai" })], {
      city: "abu-dhabi",
      locale: "en",
    })[0];
    expect(nearby.reasons).toContain("nearby");
    expect(nearby.explanation).toBe("Near your selected city");
  });

  it("uses travel as a cautious fallback outside the requested city", () => {
    const result = rankProfiles(
      [profile("traveller", { citySlug: "moscow", travelAvailable: true })],
      { city: "Dubai", locale: "en" },
    )[0];
    expect(result.reasons).toContain("travel");
    expect(result.explanation).toContain("concierge confirms");
  });

  it("marks a calendar-confirmed busy date without claiming unknown dates are free", () => {
    const candidate = profile("candidate", { citySlug: "dubai" });
    const busy = new Map<string, ReadonlySet<string>>([[candidate.id, new Set(["2026-10-14"])]]);
    const [result] = rankProfiles([candidate], {
      city: "Dubai",
      locale: "en",
      requestedDay: "2026-10-14",
      busyDaysByProfile: busy,
    });
    expect(result.explanation).toBe("The calendar marks the selected date as busy");
    expect(
      rankProfiles([candidate], { city: "Dubai", locale: "en", requestedDay: "2026-10-14" })[0]
        .explanation,
    ).toContain("current status");
  });

  it("never recommends an explicitly unpublished profile", () => {
    const draft = profile("draft", { status: "draft" });
    const published = profile("published", { status: "published" });
    expect(rankProfiles([draft, published]).map((item) => item.profile.id)).toEqual(["published"]);
  });
});
