import { describe, expect, it } from "vitest";
import { canShowVerifiedTrust, publicTrustLabel } from "./trust-policy";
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
    expect(publicTrustLabel("pending", "owner", "ru")).toBe("Заявка на проверке");
    expect(publicTrustLabel("rejected", "owner", "en")).toBe("Not verified");
  });

  it("keeps the client-facing trust module limited to server RPCs", () => {
    expect(Object.keys(trustApi).sort()).toEqual([
      "adminReviewTrust",
      "adminTrustQueue",
      "trustMyClaims",
      "trustRequest",
      "trustRevokeConsent",
    ]);
  });
});
