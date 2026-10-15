import { describe, expect, it } from "vitest";
import {
  canRequestTrustClaim,
  canPublishTrustedProfile,
  canShowVerifiedTrust,
  effectiveTrustState,
  publicStatusForState,
  publicTrustLabel,
  stateForReview,
} from "./trust-policy";
import * as trustApi from "./trust.server";

describe("trust policy", () => {
  it("only allows the explicit reviewed state to use a verified badge", () => {
    expect(canShowVerifiedTrust("verified")).toBe(true);
    expect(canShowVerifiedTrust("pending")).toBe(false);
    expect(canShowVerifiedTrust("rejected")).toBe(false);
    expect(canShowVerifiedTrust("reverification")).toBe(false);
    expect(canShowVerifiedTrust("unverified")).toBe(false);
  });

  it("keeps agency representation separate from the individual", () => {
    expect(publicTrustLabel("verified", "agency", "en")).toContain("Agency");
    expect(publicTrustLabel("verified", "agency", "en")).not.toContain("identity");
    expect(publicTrustLabel("verified", "manager", "en")).toContain("manager");
    expect(stateForReview("owner", "verified")).toBe("individual_model");
    expect(stateForReview("agency", "verified")).toBe("verified_agency");
    expect(stateForReview("manager", "verified")).toBe("agency_manager");
    expect(publicTrustLabel("pending", "owner", "ru")).toBe("Заявка на проверке");
    expect(publicTrustLabel("rejected", "owner", "en")).toBe("Not verified");
  });

  it("rejects impersonation and publication without active consent", () => {
    const base = {
      state: "individual_model" as const,
      role: "owner" as const,
      claimedTgUserId: 42,
      consentActive: true,
      validUntil: "2099-01-01T00:00:00.000Z",
      now: Date.parse("2026-01-01T00:00:00.000Z"),
    };
    expect(canPublishTrustedProfile({ ...base, actorTgUserId: 99 })).toBe(false);
    expect(canPublishTrustedProfile({ ...base, actorTgUserId: 42, consentActive: false })).toBe(
      false,
    );
    expect(
      canPublishTrustedProfile({
        ...base,
        actorTgUserId: 42,
        state: "verified_agency",
        role: "owner",
      }),
    ).toBe(false);
    expect(
      canPublishTrustedProfile({
        ...base,
        actorTgUserId: 42,
        validUntil: "2025-01-01T00:00:00.000Z",
      }),
    ).toBe(false);
  });

  it("enforces adult-only intake and claimant ownership", () => {
    expect(
      canRequestTrustClaim({ age: 17, actorTgUserId: 42, existingClaimantTgUserId: null }),
    ).toBe(false);
    expect(canRequestTrustClaim({ age: 18, actorTgUserId: 42, existingClaimantTgUserId: 99 })).toBe(
      false,
    );
    expect(canRequestTrustClaim({ age: 18, actorTgUserId: 42, existingClaimantTgUserId: 42 })).toBe(
      true,
    );
  });

  it("downgrades withdrawn or expired trust to pending review", () => {
    expect(publicStatusForState("individual_model")).toBe("verified");
    expect(publicStatusForState("agency_manager")).toBe("verified");
    expect(publicStatusForState("suspended")).toBe("rejected");
    expect(publicStatusForState("blocked")).toBe("rejected");
    expect(
      effectiveTrustState({ state: "individual_model", consentActive: false, validUntil: null }),
    ).toBe("pending_review");
    expect(
      effectiveTrustState({
        state: "verified_agency",
        consentActive: true,
        validUntil: "2025-01-01T00:00:00.000Z",
        now: Date.parse("2026-01-01T00:00:00.000Z"),
      }),
    ).toBe("pending_review");
  });

  it("keeps the client-facing trust module limited to server RPCs", () => {
    expect(Object.keys(trustApi).sort()).toEqual([
      "adminGuestTrustQueue",
      "adminResolveTrustReport",
      "adminReviewGuestTrust",
      "adminReviewTrust",
      "adminTrustQueue",
      "adminTrustReports",
      "guestTrustBadge",
      "guestTrustRequest",
      "trustMyClaims",
      "trustReport",
      "trustRequest",
      "trustRevokeConsent",
    ]);
  });
});
