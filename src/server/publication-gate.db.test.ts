import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import postgres from "postgres";
import { freshDatabase } from "@/test-utils/fresh-db";

// The 18+/consent gate (ensurePublicationGate in db.ts) on a real Postgres:
// without a manager's valid document check AND consent a profile is never in
// the public catalogue, revoking either hides it at once, and it comes back by
// itself once both are recorded. This file switches the test-only auto-verify
// off (src/test-utils/auto-verify.ts) so profiles start with no records.

const BASE = process.env.TEST_DATABASE_URL;

describe.skipIf(!BASE)("18+ and consent publication gate (real DB)", () => {
  let db: typeof import("./db");
  let compliance: typeof import("./compliance");
  const retracted: string[] = [];

  beforeAll(async () => {
    const url = await freshDatabase(BASE!, "publication_gate");
    const name = new URL(url).pathname.slice(1);
    const admin = postgres(url, { max: 1, onnotice: () => {} });
    await admin.unsafe(`ALTER DATABASE "${name}" SET vhc_test.auto_verify = 'off'`);
    await admin.end();
    process.env.DATABASE_URL = url;
    vi.doMock("./channel", () => ({
      retractAnnouncement: async (id: string) => {
        retracted.push(id);
        return true;
      },
    }));
    db = await import("./db");
    compliance = await import("./compliance");
    await db.ensureSchema();
    await compliance.ensureComplianceSchema();
  });

  afterAll(async () => {
    await db.sql().end();
  });

  const publish = async (name: string) => {
    const [p] = await db.sql()<{ id: string }[]>`
      INSERT INTO profiles ${db.sql()({ name, age: 25, city_slug: "moscow", status: "published" })}
      RETURNING id`;
    return p.id;
  };
  const status = async (id: string) =>
    (
      await db.sql()<{ status: string; held: boolean }[]>`
        SELECT status, compliance_hold_at IS NOT NULL AS held FROM profiles WHERE id = ${id}`
    )[0];
  const catalogue = async () => (await db.listProfiles({ onlyPublished: true })).map((p) => p.id);

  it("keeps a profile without records out of the catalogue, even when published", async () => {
    const id = await publish("NoRecords");
    expect(await status(id)).toEqual({ status: "draft", held: true });
    expect(await catalogue()).not.toContain(id);
    // A direct publish is held back too.
    await db.sql()`UPDATE profiles SET status = 'published' WHERE id = ${id}`;
    expect((await status(id)).status).toBe("draft");
  });

  it("needs both the 18+ check and the consent, then returns by itself", async () => {
    const id = await publish("Both");
    await compliance.setAgeCheck(id, "passport", "manager");
    expect((await status(id)).status).toBe("draft");
    expect(await catalogue()).not.toContain(id);
    await compliance.setConsent(id, true, "manager");
    expect(await status(id)).toEqual({ status: "published", held: false });
    expect(await catalogue()).toContain(id);
  });

  it("revoking consent or the 18+ check hides the profile at once and pulls the post", async () => {
    const id = await publish("Revoke");
    await compliance.setAgeCheck(id, "passport", "manager");
    await compliance.setConsent(id, true, "manager");
    expect(await catalogue()).toContain(id);

    await compliance.setConsent(id, false, "manager");
    expect(await status(id)).toEqual({ status: "draft", held: true });
    expect(await catalogue()).not.toContain(id);
    expect(retracted).toContain(id);

    await compliance.setConsent(id, true, "manager");
    expect(await catalogue()).toContain(id);
    retracted.length = 0;
    await compliance.setAgeCheck(id, null, "manager");
    expect(await catalogue()).not.toContain(id);
    expect(retracted).toContain(id);
  });

  it("an expired record hides the profile in the catalogue query and on the sweep", async () => {
    const id = await publish("Expired");
    await compliance.setAgeCheck(id, "passport", "manager");
    await compliance.setConsent(id, true, "manager");
    expect(await catalogue()).toContain(id);
    // Expiry is time, not a write: the trigger cannot see it.
    await db.sql()`ALTER TABLE profile_compliance DISABLE TRIGGER vhc_compliance_changed`;
    await db.sql()`UPDATE profile_compliance SET consent_expires_at = now() - interval '1 minute'
      WHERE profile_id = ${id}`;
    await db.sql()`ALTER TABLE profile_compliance ENABLE TRIGGER vhc_compliance_changed`;
    expect((await status(id)).status).toBe("published");
    expect(await catalogue()).not.toContain(id);
    const r = await db.sweepComplianceHolds();
    expect(r.held).toBeGreaterThanOrEqual(1);
    expect(await status(id)).toEqual({ status: "draft", held: true });
    // A renewed consent brings it back.
    await compliance.setConsent(id, true, "manager");
    expect(await catalogue()).toContain(id);
  });

  it("a held profile a manager explicitly keeps as a draft does not return by itself", async () => {
    const id = await publish("KeptDraft");
    await db.sql()`UPDATE profiles SET status = 'draft' WHERE id = ${id}`;
    expect(await status(id)).toEqual({ status: "draft", held: false });
    await compliance.setAgeCheck(id, "passport", "manager");
    await compliance.setConsent(id, true, "manager");
    expect((await status(id)).status).toBe("draft");
    expect(await catalogue()).not.toContain(id);
  });

  it("confirms many held profiles at once and returns them to the catalogue", async () => {
    const a = await publish("BulkA");
    const b = await publish("BulkB");
    const draft = await publish("BulkDraftKept");
    await db.sql()`UPDATE profiles SET status = 'draft' WHERE id = ${draft}`;
    expect(await status(a)).toEqual({ status: "draft", held: true });
    const overview = await compliance.complianceOverview();
    expect(overview.find((r) => r.profileId === a)?.onHold).toBe(true);
    expect(overview.find((r) => r.profileId === draft)?.onHold).toBe(false);

    expect(await compliance.confirmComplianceMany([a, b, a, draft], "passport", "Тест")).toBe(3);
    expect(await status(a)).toEqual({ status: "published", held: false });
    expect(await status(b)).toEqual({ status: "published", held: false });
    // A profile the manager kept as a draft stays a draft.
    expect((await status(draft)).status).toBe("draft");
    const live = await catalogue();
    expect(live).toContain(a);
    expect(live).toContain(b);
    expect(live).not.toContain(draft);
  });
});
