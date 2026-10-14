import { describe, expect, it } from "vitest";
import { buildTrustPassport } from "./trust-passport";

const NOW = "2026-10-15T12:00:00.000Z";
const RECENT = "2026-10-10T12:00:00.000Z";

function completeInput() {
  return {
    profileId: "profile-1",
    now: NOW,
    relationship: {
      status: "verified" as const,
      role: "owner" as const,
      reviewedAt: RECENT,
      validUntil: "2027-01-01T00:00:00.000Z",
    },
    adultStatus: { checkedAt: RECENT },
    publicationConsent: { active: true, checkedAt: RECENT },
    video: {
      status: "approved" as const,
      checkedAt: RECENT,
      expiresAt: "2026-11-01T00:00:00.000Z",
    },
    photoUniqueness: { unique: true, checkedAt: RECENT },
  };
}

describe("trust passport", () => {
  it("aggregates only confirmed, time-bounded evidence", () => {
    const passport = buildTrustPassport(completeInput());

    expect(passport.status).toBe("verified");
    expect(passport.checks.every((check) => check.status === "confirmed")).toBe(true);
    expect(passport.checks.find((check) => check.kind === "profile_relationship")).toMatchObject({
      checkedAt: RECENT,
      expiresAt: "2027-01-01T00:00:00.000Z",
      reviewerRole: "trust_team",
      reasons: ["relationship_reviewed"],
    });
    expect(passport).not.toHaveProperty("ageDoc");
    expect(passport).not.toHaveProperty("reviewerId");
  });

  it("marks an expired check as expired instead of confirmed", () => {
    const passport = buildTrustPassport({
      ...completeInput(),
      relationship: {
        ...completeInput().relationship,
        validUntil: "2026-10-14T23:59:59.000Z",
      },
    });

    expect(passport.checks.find((check) => check.kind === "profile_relationship")).toMatchObject({
      status: "expired",
      reasons: ["check_expired"],
    });
    expect(passport.status).toBe("partial");
  });

  it("marks withdrawn consent as revoked", () => {
    const passport = buildTrustPassport({
      ...completeInput(),
      publicationConsent: { active: false, checkedAt: RECENT, revokedAt: NOW },
    });

    expect(passport.checks.find((check) => check.kind === "publication_consent")).toMatchObject({
      status: "revoked",
      reasons: ["consent_withdrawn"],
    });
    expect(passport.status).toBe("revoked");
  });

  it("keeps a partially confirmed passport explicit", () => {
    const passport = buildTrustPassport({
      profileId: "profile-2",
      now: NOW,
      adultStatus: { checkedAt: RECENT },
    });

    expect(passport.status).toBe("partial");
    expect(passport.checks.filter((check) => check.status === "confirmed")).toHaveLength(1);
    expect(passport.checks.find((check) => check.kind === "publication_consent")).toMatchObject({
      status: "unavailable",
      reasons: ["evidence_unavailable"],
    });
  });

  it("does not treat a photo match or pending review as trust", () => {
    const passport = buildTrustPassport({
      ...completeInput(),
      relationship: {
        ...completeInput().relationship,
        status: "reverification",
      },
      photoUniqueness: { unique: false, checkedAt: RECENT },
    });

    expect(passport.status).toBe("revoked");
    expect(passport.checks.find((check) => check.kind === "profile_relationship")).toMatchObject({
      status: "pending",
      reasons: ["review_pending"],
    });
    expect(passport.checks.find((check) => check.kind === "photo_uniqueness")).toMatchObject({
      status: "revoked",
      reasons: ["photo_match_found"],
    });
  });
});
