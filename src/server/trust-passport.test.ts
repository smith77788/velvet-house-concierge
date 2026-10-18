import { describe, expect, it } from "vitest";
import { buildTrustPassport, expiryFromPolicy, TRUST_PASSPORT_EXPIRY_DAYS } from "./trust-passport";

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

  it("does not confuse a missing consent record with a withdrawal", () => {
    const passport = buildTrustPassport({
      ...completeInput(),
      publicationConsent: { checkedAt: null },
    });

    expect(passport.checks.find((check) => check.kind === "publication_consent")).toMatchObject({
      status: "unavailable",
      reasons: ["consent_not_recorded"],
      reviewerRole: null,
    });
    expect(passport.status).toBe("partial");
  });

  it("treats an explicit inactive consent record as revoked", () => {
    const passport = buildTrustPassport({
      ...completeInput(),
      publicationConsent: { active: false, checkedAt: RECENT },
    });

    expect(passport.checks.find((check) => check.kind === "publication_consent")).toMatchObject({
      status: "revoked",
      reasons: ["consent_withdrawn"],
    });
    expect(passport.status).toBe("revoked");
  });

  it("does not publish a badge for revoked or expired age evidence", () => {
    const revoked = buildTrustPassport({
      ...completeInput(),
      adultStatus: { checkedAt: RECENT, revokedAt: NOW },
    });
    const expired = buildTrustPassport({
      ...completeInput(),
      adultStatus: { checkedAt: RECENT, expiresAt: "2026-10-14T23:59:59.000Z" },
    });

    expect(revoked.checks.find((check) => check.kind === "adult_status")).toMatchObject({
      status: "revoked",
    });
    expect(expired.checks.find((check) => check.kind === "adult_status")).toMatchObject({
      status: "expired",
    });
    expect(revoked.status).not.toBe("verified");
    expect(expired.status).not.toBe("verified");
  });

  it("derives bounded age and consent expiry dates from policy", () => {
    const ageExpiresAt = expiryFromPolicy(RECENT, TRUST_PASSPORT_EXPIRY_DAYS.adultStatus);
    const consentExpiresAt = expiryFromPolicy(
      RECENT,
      TRUST_PASSPORT_EXPIRY_DAYS.publicationConsent,
    );
    const passport = buildTrustPassport({
      ...completeInput(),
      adultStatus: { checkedAt: RECENT },
      publicationConsent: { active: true, checkedAt: RECENT },
    });

    expect(ageExpiresAt).toBe("2027-04-08T12:00:00.000Z");
    expect(consentExpiresAt).toBe(ageExpiresAt);
    expect(passport.checks.find((check) => check.kind === "adult_status")).toMatchObject({
      status: "confirmed",
      expiresAt: ageExpiresAt,
    });
    expect(passport.checks.find((check) => check.kind === "publication_consent")).toMatchObject({
      status: "confirmed",
      expiresAt: consentExpiresAt,
    });
  });

  it("keeps a rejected check distinct from an explicit revocation", () => {
    const passport = buildTrustPassport({
      ...completeInput(),
      adultStatus: { checkedAt: RECENT, rejected: true },
    });

    expect(passport.checks.find((check) => check.kind === "adult_status")).toMatchObject({
      status: "unavailable",
      reasons: ["check_rejected"],
    });
    expect(passport.status).toBe("partial");
  });

  it("binds the passport revision to evidence, not generation time", () => {
    const first = buildTrustPassport(completeInput());
    const second = buildTrustPassport({ ...completeInput(), now: "2026-10-15T12:00:10.000Z" });
    const changed = buildTrustPassport({
      ...completeInput(),
      adultStatus: { checkedAt: "2026-10-11T12:00:00.000Z" },
    });

    expect(second.revision).toBe(first.revision);
    expect(changed.revision).not.toBe(first.revision);
    expect(first.revision).toMatch(/^[a-f0-9]{64}$/);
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
