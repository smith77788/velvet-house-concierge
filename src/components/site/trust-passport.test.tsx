import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { TrustPassport } from "./TrustPassport";
import { PLACEHOLDER_PROFILES } from "@/lib/profiles";

const profile = {
  ...PLACEHOLDER_PROFILES[0],
  trustStatus: "verified" as const,
  trustRole: "owner" as const,
  trustReviewedAt: "2026-10-01T12:00:00Z",
  trustValidUntil: "2027-03-30T12:00:00Z",
};

describe("TrustPassport", () => {
  it("shows evidence without reviewer identity", () => {
    const html = renderToStaticMarkup(<TrustPassport profile={profile} locale="en" />);
    expect(html).toContain("Trust passport");
    expect(html).toContain("Reviewed");
    expect(html).toContain("Valid until");
    expect(html).not.toContain("reviewed_by");
  });

  it("does not imply verification for an unreviewed profile", () => {
    const html = renderToStaticMarkup(
      <TrustPassport profile={{ ...profile, trustStatus: "pending" }} locale="ru" />,
    );
    expect(html).toBe("");
  });
});
