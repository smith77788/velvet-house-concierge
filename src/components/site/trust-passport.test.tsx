import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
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
    const html = renderToStaticMarkup(
      <QueryClientProvider client={new QueryClient()}>
        <TrustPassport profile={profile} locale="en" />
      </QueryClientProvider>,
    );
    expect(html).toContain("Profile checks");
    expect(html).not.toContain("Trust passport");
    expect(html).toContain("Reviewed");
    expect(html).toContain("Valid until");
    expect(html).not.toContain("reviewed_by");
  });

  it("does not imply verification for an unreviewed profile", () => {
    const html = renderToStaticMarkup(
      <QueryClientProvider client={new QueryClient()}>
        <TrustPassport profile={{ ...profile, trustStatus: "pending" }} locale="ru" />
      </QueryClientProvider>,
    );
    expect(html).toBe("");
  });
});

describe("hasPublicEvidence", () => {
  it("hides a passport where nothing is reviewed yet", async () => {
    const { hasPublicEvidence } = await import("@/lib/trust-passport-public");
    const base = { generatedAt: new Date().toISOString() } as never;
    expect(
      hasPublicEvidence({
        ...(base as object),
        status: "unverified",
        checks: [{ kind: "adult_status", status: "unavailable" }],
      } as never),
    ).toBe(false);
    expect(
      hasPublicEvidence({
        ...(base as object),
        status: "unverified",
        checks: [{ kind: "adult_status", status: "confirmed" }],
      } as never),
    ).toBe(true);
    expect(hasPublicEvidence({ ...(base as object), status: "partial", checks: [] } as never)).toBe(
      true,
    );
  });
});
