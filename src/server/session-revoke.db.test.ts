import { beforeAll, describe, expect, it } from "vitest";
import { freshDatabase } from "@/test-utils/fresh-db";

// Real Postgres only when TEST_DATABASE_URL is set (own empty database).
const url = process.env.TEST_DATABASE_URL;
const TOKEN = "123:session-revoke";

describe.skipIf(!url)("ending website sessions on Postgres", () => {
  let revoke: typeof import("./session-revoke");
  let session: typeof import("./client-session");
  let audit: typeof import("./admin-audit");
  let db: typeof import("./db");

  beforeAll(async () => {
    process.env.DATABASE_URL = await freshDatabase(url!, "session_revoke");
    process.env.BOT_TOKEN = TOKEN;
    db = await import("./db");
    revoke = await import("./session-revoke");
    session = await import("./client-session");
    audit = await import("./admin-audit");
  });

  it("ends older cookies, keeps newer ones and survives a reload from the database", async () => {
    const old = session.signSession({ id: 501 }, TOKEN, Date.now() - 60_000)!;
    const bystander = session.signSession({ id: 502 }, TOKEN, Date.now() - 60_000)!;
    expect(session.readSession(old, TOKEN)?.id).toBe(501);

    const cutoff = await revoke.revokeSessions(501, 100);
    const fresh = session.signSession({ id: 501 }, TOKEN, cutoff + 1)!;
    expect(session.readSession(old, TOKEN)).toBeNull();
    expect(session.readSession(fresh, TOKEN)?.id).toBe(501);
    expect(session.readSession(bystander, TOKEN)?.id).toBe(502);

    // Another process (or a restart) learns the cut-off from the table.
    session.setRevokedSessions([]);
    expect(session.readSession(old, TOKEN)?.id).toBe(501);
    expect(await revoke.refreshSessionRevocations()).toBe(1);
    expect(session.readSession(old, TOKEN)).toBeNull();
    expect(session.readSession(fresh, TOKEN)?.id).toBe(501);
  });

  it("rejects a bad id", async () => {
    await expect(revoke.revokeSessions(0, null)).rejects.toThrow("BAD_ID");
  });

  it("shows settings changes in the unified journal without their values", async () => {
    // Every source table present, as in production: each query must match its schema.
    await (await import("./trust")).ensureTrustSchema();
    await (await import("./marketing/schema")).ensureMarketingSchema();
    const crm = await import("./crm");
    await crm.audit({ id: 100, first_name: "Owner" }, "Менеджер добавлен", "300");
    await db.setSettingWithAudit("contact_phone", "+7 900 123 45 67", "owner", "новый номер");
    const events = await audit.listUnifiedAudit();
    const setting = events.find((e) => e.source === "settings");
    expect(setting).toMatchObject({ entityId: "contact_phone", detail: "новый номер" });
    expect(JSON.stringify(events)).not.toContain("123 45 67");
    expect(events.some((e) => e.source === "crm" && e.action === "Менеджер добавлен")).toBe(true);
  });
});
