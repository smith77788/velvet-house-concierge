import { beforeAll, describe, expect, it } from "vitest";
import { freshDatabase } from "@/test-utils/fresh-db";

// Trust intake against a real Postgres: only the placement's own side may ask
// for a review, and bot complaints reach the trust queue only for profiles that
// carry a trust record. Runs only when TEST_DATABASE_URL is set.
const url = process.env.TEST_DATABASE_URL;

describe.skipIf(!url)("trust intake and report bridge on Postgres", () => {
  let db: typeof import("./db");
  let trust: typeof import("./trust");
  let listings: typeof import("./listings");
  let compliance: typeof import("./compliance");
  const MODEL = 1001;
  const AGENCY = 2002;
  const STRANGER = 3003;
  const GUEST = 4004;
  let n = 0;

  const profile = async (owner: number | null, kind: "model" | "agency" | null) => {
    const id = await db.insertProfile({
      name: `Profile ${++n}`,
      age: 25,
      city_slug: "moscow",
      languages: [],
      interests: [],
      short_intro: "",
      bio: "",
      height_cm: null,
      availability: "available",
      travel_available: false,
      featured: false,
      status: "published",
    });
    await listings.ensureListingSchema();
    await db.sql()`UPDATE profiles SET owner_tg_id = ${owner}, owner_kind = ${kind} WHERE id = ${id}`;
    return id;
  };

  beforeAll(async () => {
    process.env.DATABASE_URL = await freshDatabase(url!, "trust");
    process.env.BOT_TOKEN = "123:fake";
    db = await import("./db");
    listings = await import("./listings");
    compliance = await import("./compliance");
    trust = await import("./trust");
    await db.ensureSchema();
  });

  it("refuses claims from accounts that did not place the profile", async () => {
    const imported = await profile(null, null);
    const placed = await profile(MODEL, "model");
    expect(await trust.requestTrustClaim({ id: STRANGER }, imported)).toEqual({
      ok: false,
      reason: "not_found",
    });
    expect(await trust.requestTrustClaim({ id: STRANGER }, placed, "owner")).toEqual({
      ok: false,
      reason: "not_found",
    });
    // A refused stranger leaves no row that could lock the real owner out.
    expect(await trust.requestTrustClaim({ id: MODEL }, placed)).toEqual({
      ok: true,
      status: "pending",
    });
    const [claim] = await trust.listMyTrustClaims(MODEL);
    expect(claim).toMatchObject({
      profileId: placed,
      role: "owner",
      representativeStatus: "pending",
    });
  });

  it("recognises the claimant's own row (BIGINT ids come back as strings)", async () => {
    const id = await profile(MODEL, "model");
    await trust.requestTrustClaim({ id: MODEL }, id);
    expect(await trust.requestTrustClaim({ id: MODEL }, id)).toEqual({
      ok: true,
      status: "pending",
    });
    expect(await trust.revokeTrustConsent(MODEL, id)).toBe(true);
    expect(await trust.requestTrustClaim({ id: MODEL }, id)).toEqual({
      ok: false,
      reason: "cooldown",
    });
  });

  it("derives the role from the placement and rejects a mismatched one", async () => {
    const id = await profile(AGENCY, "agency");
    expect(await trust.requestTrustClaim({ id: AGENCY }, id, "owner")).toEqual({
      ok: false,
      reason: "not_found",
    });
    const mine = await trust.listMyTrustProfiles(AGENCY);
    expect(mine.find((p) => p.profileId === id)?.roles).toEqual(["agency", "manager"]);
    expect(await trust.requestTrustClaim({ id: AGENCY }, id)).toEqual({
      ok: true,
      status: "pending",
    });
    expect((await trust.listTrustQueue()).find((q) => q.profileId === id)?.role).toBe("agency");
  });

  it("lets the consenting model claim an agency placement as its owner", async () => {
    const id = await profile(AGENCY, "agency");
    await db.sql()`UPDATE profiles SET model_tg_id = ${MODEL} WHERE id = ${id}`;
    expect((await trust.listMyTrustProfiles(MODEL)).find((p) => p.profileId === id)?.roles).toEqual(
      ["owner"],
    );
  });

  it("publishes review evidence only while verification is effective", async () => {
    const id = await profile(MODEL, "model");
    await trust.requestTrustClaim({ id: MODEL }, id, "owner");
    await compliance.setAgeCheck(id, "passport", "manager");
    await compliance.setConsent(id, true, "manager");
    expect(await trust.reviewTrustClaim(999, id, "verified", "manual_review")).toEqual({
      ok: true,
      status: "verified",
    });
    const current = (await trust.listPublicTrust([id])).get(id);
    expect(current).toMatchObject({ status: "verified", role: "owner" });
    expect(current?.reviewedAt).toBeTruthy();
    expect(current?.validUntil).toBeTruthy();

    await db.sql()`UPDATE profile_trust SET valid_until = now() - interval '1 minute' WHERE profile_id = ${id}`;
    const expired = (await trust.listPublicTrust([id])).get(id);
    expect(expired).toMatchObject({ status: "pending", reviewedAt: null, validUntil: null });
  });

  it("refuses a verified model claim until age and consent evidence are both current", async () => {
    const id = await profile(MODEL, "model");
    await trust.requestTrustClaim({ id: MODEL }, id, "owner");
    expect(await trust.reviewTrustClaim(999, id, "verified", "manual_review")).toEqual({
      ok: false,
      reason: "evidence_missing",
    });
    await compliance.setAgeCheck(id, "passport", "manager");
    expect(await trust.reviewTrustClaim(999, id, "verified", "manual_review")).toEqual({
      ok: false,
      reason: "evidence_missing",
    });
    await compliance.setConsent(id, true, "manager");
    expect(await trust.reviewTrustClaim(999, id, "verified", "manual_review")).toEqual({
      ok: true,
      status: "verified",
    });
  });

  it("keeps guest verification separate, expiring, and auditable", async () => {
    const guest = 5005;
    expect(await trust.requestGuestVerification(guest)).toEqual({ ok: true, status: "pending" });
    expect((await trust.getGuestVerificationBadge(guest)).status).toBe("pending");
    expect(
      await trust.reviewGuestVerification(999, guest, "verified", null, "manual_review"),
    ).toEqual({ ok: false, reason: "method_required" });
    expect(
      await trust.reviewGuestVerification(
        999,
        guest,
        "verified",
        "telegram_account",
        "manual_review",
      ),
    ).toEqual({ ok: true, status: "verified" });
    const badge = await trust.getGuestVerificationBadge(guest);
    expect(badge).toMatchObject({ status: "verified", reviewerRole: "trust_team" });
    expect(badge).not.toHaveProperty("reviewedBy");
    expect(
      (await trust.getGuestVerificationBadge(guest, new Date("2099-01-01T00:00:00.000Z"))).status,
    ).toBe("expired");
  });

  it("copies only trust-relevant bot reports on profiles with a trust record", async () => {
    const plain = await profile(MODEL, "model");
    expect(await trust.mirrorReportToTrust(GUEST, plain, "consent")).toBe(false);
    const claimed = await profile(MODEL, "model");
    await trust.requestTrustClaim({ id: MODEL }, claimed);
    expect(await trust.mirrorReportToTrust(GUEST, claimed, "explicit")).toBe(false);
    expect(await trust.mirrorReportToTrust(GUEST, claimed, "consent")).toBe(true);
    const reports = await trust.listTrustReports();
    expect(reports.filter((r) => r.profileId === claimed).map((r) => r.reason)).toEqual([
      "no_consent",
    ]);
    expect(reports.some((r) => r.profileId === plain)).toBe(false);
  });

  it("lets a manager confirm and revoke the relationship and video directly", async () => {
    const ADMIN = 9009;
    const { getTrustPassport } = await import("./trust-passport");
    const { adminSetVideoCheck } = await import("./video-check");
    const status = async (id: string, kind: string) =>
      (await getTrustPassport(id)).checks.find((c) => c.kind === kind)?.status;

    // House profile with no claim: age and consent come first.
    const house = await profile(null, null);
    expect(await trust.adminSetRelationship(ADMIN, house, true)).toEqual({
      ok: false,
      reason: "evidence_missing",
    });
    await compliance.setAgeCheck(house, "passport", "admin");
    await compliance.setConsent(house, true, "admin");
    expect(await trust.adminSetRelationship(ADMIN, house, true)).toEqual({ ok: true });
    expect(await status(house, "profile_relationship")).toBe("confirmed");
    expect((await trust.listPublicTrust([house])).get(house)?.status).toBe("verified");
    expect(await trust.adminRelationshipRole(house)).toBe("agency");
    // The manager switches whose profile it is; the card follows at once.
    expect(await trust.adminSetRelationship(ADMIN, house, true, "owner")).toEqual({ ok: true });
    expect(await trust.adminRelationshipRole(house)).toBe("owner");
    expect((await trust.listPublicTrust([house])).get(house)).toMatchObject({
      status: "verified",
      role: "owner",
    });
    expect(await trust.adminSetRelationship(ADMIN, house, true, "manager")).toEqual({ ok: true });
    expect((await trust.listPublicTrust([house])).get(house)?.role).toBe("manager");
    // Renewing without a choice keeps the last one.
    expect(await trust.adminSetRelationship(ADMIN, house, true)).toEqual({ ok: true });
    expect(await trust.adminRelationshipRole(house)).toBe("manager");
    expect(await trust.adminSetRelationship(ADMIN, house, false)).toEqual({ ok: true });
    expect(await status(house, "profile_relationship")).toBe("unavailable");

    // A pending claim from the model is activated as hers, not replaced.
    const OWNER = 5005;
    const placed = await profile(OWNER, "model");
    expect(await trust.requestTrustClaim({ id: OWNER }, placed)).toEqual({
      ok: true,
      status: "pending",
    });
    await compliance.setAgeCheck(placed, "passport", "admin");
    await compliance.setConsent(placed, true, "admin");
    expect(await trust.adminSetRelationship(ADMIN, placed, true)).toEqual({ ok: true });
    const [claim] = (await trust.listMyTrustClaims(OWNER)).filter((c) => c.profileId === placed);
    expect(claim).toMatchObject({ representativeStatus: "active", status: "verified" });
    expect(await status(placed, "profile_relationship")).toBe("confirmed");
    expect(await trust.adminSetRelationship(ADMIN, placed, false)).toEqual({ ok: true });
    expect(await status(placed, "profile_relationship")).toBe("revoked");
    expect(await trust.adminSetRelationship(ADMIN, placed, true)).toEqual({ ok: true });
    expect(await status(placed, "profile_relationship")).toBe("confirmed");

    expect(await status(house, "video_presence")).toBe("unavailable");
    await adminSetVideoCheck(house, true, ADMIN, "admin");
    const video = (await getTrustPassport(house)).checks.find((c) => c.kind === "video_presence");
    expect(video?.status).toBe("confirmed");
    expect(video?.expiresAt).not.toBeNull();
    await adminSetVideoCheck(house, false, ADMIN, "admin");
    expect(await status(house, "video_presence")).toBe("unavailable");
  });
});
