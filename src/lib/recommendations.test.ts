import { describe, expect, it } from "vitest";
import { PLACEHOLDER_PROFILES, type ProfileRow } from "./profiles";
import { hasRecommendationSignals, rankProfiles } from "./recommendations";

const profile = (id: string, patch: Partial<ProfileRow>): ProfileRow => ({
  ...PLACEHOLDER_PROFILES[0],
  id,
  name: id,
  ...patch,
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
});
