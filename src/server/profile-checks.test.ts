import { describe, expect, it } from "vitest";
import {
  calculateProfileQuality,
  PROFILE_REVIEW_DAYS,
  PROFILE_REVIEW_SOON_DAYS,
} from "./profile-checks";
import { isAgeCheckCurrent } from "./profile-checks";

const NOW = "2026-10-15T12:00:00.000Z";

function completeProfile() {
  return {
    photoCount: 3,
    hasCover: true,
    name: "Alice",
    shortIntro: "Discreet and available for private requests.",
    bio: "A complete profile with clear details for the concierge team.",
    details: [{ label: "Style", value: "Discreet" }],
    cities: ["Dubai", "Abu Dhabi"],
    languages: ["English", "Russian"],
    availability: "available" as const,
    updatedAt: "2026-10-01T12:00:00.000Z",
    now: NOW,
    trustStatus: "verified" as const,
    trustValidUntil: "2027-01-01T00:00:00.000Z",
    verificationExpiresAt: "2027-01-01T00:00:00.000Z",
    videoStatus: "approved" as const,
    videoCheckedAt: "2026-10-10T12:00:00.000Z",
    videoExpiresAt: "2026-11-10T12:00:00.000Z",
    photoCheckedAt: "2026-10-10T12:00:00.000Z",
    conflictCount: 0,
    photoDuplicateCount: 0,
  };
}

describe("profile quality score", () => {
  it("reaches exactly 100 only when every component is complete", () => {
    const result = calculateProfileQuality(completeProfile());

    expect(result.score).toBe(100);
    expect(result.band).toBe("strong");
    expect(result.freshnessState).toBe("fresh");
    expect(result.nextReviewAt).toBe("2026-10-31T12:00:00.000Z");
    expect(result.components.reduce((sum, component) => sum + component.maxScore, 0)).toBe(100);
  });

  it("has a stable zero boundary for a completely empty profile", () => {
    const result = calculateProfileQuality({
      photoCount: 0,
      hasCover: false,
      availability: "unavailable",
      trustStatus: "unverified",
      now: NOW,
    });

    expect(result.score).toBe(0);
    expect(result.band).toBe("critical");
    expect(result.freshnessState).toBe("unknown");
    expect(result.nextReviewAt).toBeNull();
  });

  it("marks the earliest review anchor stale when verification has expired", () => {
    const result = calculateProfileQuality({
      ...completeProfile(),
      updatedAt: "2026-01-01T12:00:00.000Z",
      trustStatus: "expired",
      trustValidUntil: "2026-10-14T12:00:00.000Z",
      verificationExpiresAt: "2026-10-14T12:00:00.000Z",
      videoStatus: "expired",
      videoExpiresAt: "2026-10-14T12:00:00.000Z",
      conflictCount: 1,
      photoDuplicateCount: 1,
    });

    expect(result.freshnessState).toBe("stale");
    expect(result.nextReviewAt).toBe("2026-01-31T12:00:00.000Z");
    expect(result.components.find((component) => component.key === "conflicts")).toMatchObject({
      score: 0,
      state: "conflict",
    });
    expect(
      result.components.find((component) => component.key === "photo_duplicates"),
    ).toMatchObject({
      score: 0,
      state: "conflict",
    });
  });

  it("fails closed when trust is revoked despite a future source expiry", () => {
    const result = calculateProfileQuality({
      ...completeProfile(),
      trustStatus: "revoked",
      trustValidUntil: "2027-01-01T00:00:00.000Z",
      verificationExpiresAt: "2027-01-01T00:00:00.000Z",
    });

    expect(result.freshnessState).toBe("stale");
    expect(result.nextReviewAt).toBe(NOW);
    expect(
      result.components.find((component) => component.key === "verification_freshness"),
    ).toMatchObject({ score: 0, state: "missing" });
  });

  it("uses due-soon and stale boundaries without leaking a score into public checks", () => {
    const dueSoon = calculateProfileQuality({
      ...completeProfile(),
      updatedAt: new Date(
        Date.parse(NOW) - (PROFILE_REVIEW_DAYS - PROFILE_REVIEW_SOON_DAYS + 1) * 86_400_000,
      ).toISOString(),
    });
    expect(dueSoon.freshnessState).toBe("due_soon");

    const stale = calculateProfileQuality({
      ...completeProfile(),
      updatedAt: new Date(Date.parse(NOW) - PROFILE_REVIEW_DAYS * 86_400_000).toISOString(),
    });
    expect(stale.freshnessState).toBe("stale");
  });
});

describe("public age check freshness", () => {
  const checkedAt = "2026-10-01T12:00:00.000Z";

  it("accepts a current explicit expiry", () => {
    expect(
      isAgeCheckCurrent(
        {
          ageCheckedAt: checkedAt,
          ageExpiresAt: "2027-01-01T00:00:00.000Z",
          ageRevokedAt: null,
        },
        "2026-10-15T12:00:00.000Z",
      ),
    ).toBe(true);
  });

  it("fails closed for revoked, expired, future, and missing checks", () => {
    const now = "2026-10-15T12:00:00.000Z";
    expect(
      isAgeCheckCurrent(
        {
          ageCheckedAt: checkedAt,
          ageExpiresAt: "2027-01-01T00:00:00.000Z",
          ageRevokedAt: now,
        },
        now,
      ),
    ).toBe(false);
    expect(
      isAgeCheckCurrent(
        {
          ageCheckedAt: checkedAt,
          ageExpiresAt: "2026-10-15T12:00:00.000Z",
          ageRevokedAt: null,
        },
        now,
      ),
    ).toBe(false);
    expect(
      isAgeCheckCurrent(
        {
          ageCheckedAt: "2026-10-16T12:00:00.000Z",
          ageExpiresAt: "2027-01-01T00:00:00.000Z",
          ageRevokedAt: null,
        },
        now,
      ),
    ).toBe(false);
    expect(isAgeCheckCurrent(undefined, now)).toBe(false);
  });

  it("applies the 180-day policy to legacy rows without an expiry", () => {
    expect(
      isAgeCheckCurrent(
        { ageCheckedAt: checkedAt, ageExpiresAt: null, ageRevokedAt: null },
        "2027-03-30T11:59:59.000Z",
      ),
    ).toBe(true);
    expect(
      isAgeCheckCurrent(
        { ageCheckedAt: checkedAt, ageExpiresAt: null, ageRevokedAt: null },
        "2027-03-30T12:00:00.000Z",
      ),
    ).toBe(false);
  });
});
