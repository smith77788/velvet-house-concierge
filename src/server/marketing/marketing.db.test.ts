import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { freshDatabase } from "@/test-utils/fresh-db";

// Marketing module against a real Postgres: additive schema, views without
// sensitive columns, append-only audit, the sync → attribution → report path,
// consent and stop list, quarantine and retention.

const BASE = process.env.TEST_DATABASE_URL;
const OWNER = { id: 1, name: "owner" };

describe.skipIf(!BASE)("marketing module (real DB)", () => {
  let sql: typeof import("@/server/db").sql;
  let db: typeof import("@/server/db");
  let schema: typeof import("./schema");
  let m: typeof import("./module");
  let consent: typeof import("./consent");
  let identity: typeof import("./identity");
  let quarantine: typeof import("./quarantine");
  let campaigns: typeof import("./campaigns");
  let reports: typeof import("./reports");

  async function client(tg: number | null, extra: Record<string, unknown> = {}): Promise<string> {
    const [r] = await sql()<{ id: string }[]>`
      INSERT INTO clients ${sql()({ tg_user_id: tg, display_name: `c${tg ?? "x"}`, ...extra })} RETURNING id`;
    return r.id;
  }

  async function doneBooking(clientId: string, tg: number | null): Promise<string> {
    const id = await db.insertLead({
      name: "g",
      city: "moscow",
      method: "telegram",
      contact: "@g",
      locale: "ru",
      tg_user_id: tg ?? undefined,
    });
    await sql()`UPDATE leads SET client_id = ${clientId} WHERE id = ${id}`;
    await db.updateLeadStatus(id, "closed", "done");
    return id;
  }

  beforeAll(async () => {
    process.env.DATABASE_URL = await freshDatabase(BASE!, "marketing");
    process.env.MKT_PII_KEYS = `1:${"k".repeat(40)}`;
    process.env.MKT_PII_PEPPER = "p".repeat(40);
    db = await import("@/server/db");
    ({ sql } = db);
    schema = await import("./schema");
    await schema.ensureMarketingSchema();
    m = await import("./module");
    consent = await import("./consent");
    identity = await import("./identity");
    quarantine = await import("./quarantine");
    campaigns = await import("./campaigns");
    reports = await import("./reports");
  });

  afterAll(async () => {
    await sql().end();
  });

  it("is additive: dropping and recreating it leaves every other table as it was", async () => {
    const { ensureAllSchemas } = await import("@/server/schema");
    await ensureAllSchemas();
    const columns = () => sql()`
      SELECT table_name, column_name, data_type, column_default FROM information_schema.columns
      WHERE table_schema = current_schema() AND table_name NOT LIKE 'mkt_%'
      ORDER BY 1, 2`;
    const before = await columns();
    await sql()`DROP VIEW IF EXISTS mkt_v_clients, mkt_v_bookings, mkt_v_access_payments`;
    await sql()
      .unsafe(`DROP TABLE IF EXISTS mkt_audit, mkt_booking_financials, mkt_booking_attributions,
      mkt_source_touches, mkt_campaign_costs, mkt_campaigns, mkt_quarantine, mkt_import_batches,
      mkt_suppression, mkt_consent_events, mkt_merge_log, mkt_merge_candidates, mkt_identities,
      mkt_channel_policies, mkt_sources`);
    await sql()`DROP FUNCTION IF EXISTS mkt_audit_immutable()`;
    expect(await columns()).toEqual(before);
    schema.resetMarketingSchemaCache();
    await schema.ensureMarketingSchema();
    await schema.ensureMarketingSchema();
    expect(await columns()).toEqual(before);
    const [t] = await sql()<{ n: number }[]>`
      SELECT COUNT(*)::int AS n FROM information_schema.tables
      WHERE table_schema = current_schema() AND table_name LIKE 'mkt_%' AND table_type = 'BASE TABLE'`;
    expect(t.n).toBe(15);
  });

  it("exposes only allow-listed columns in the reporting views", async () => {
    for (const [view, allowed] of Object.entries(schema.VIEW_COLUMNS)) {
      const cols = await sql()<{ column_name: string }[]>`
        SELECT column_name FROM information_schema.columns
        WHERE table_schema = current_schema() AND table_name = ${view} ORDER BY ordinal_position`;
      expect(cols.map((c) => c.column_name)).toEqual([...allowed]);
      for (const c of cols) {
        expect(c.column_name).not.toMatch(
          /note|about|text_|message|intent|profile|contact|phone|email|username/,
        );
      }
    }
  });

  it("keeps the audit log append-only except for the retention sweep", async () => {
    const { mktAudit } = await import("./audit");
    await mktAudit({ actor: OWNER, action: "test", entity: "test" });
    await expect(sql()`UPDATE mkt_audit SET action = 'x'`).rejects.toThrow(/append-only/);
    await expect(sql()`DELETE FROM mkt_audit`).rejects.toThrow(/append-only/);
    await sql()`ALTER TABLE mkt_audit DISABLE TRIGGER mkt_audit_immutable`;
    await sql()`UPDATE mkt_audit SET created_at = now() - interval '4 years' WHERE action = 'test'`;
    await sql()`ALTER TABLE mkt_audit ENABLE TRIGGER mkt_audit_immutable`;
    const out = await m.purgeMarketing();
    expect(out.audit).toBe(1);
  });

  it("attributes a completed booking and paid access to the campaign that brought the guest", async () => {
    await m.setMarketingEnabled(true, OWNER);
    await sql()`INSERT INTO settings (key, value) VALUES ('x', 'y') ON CONFLICT DO NOTHING`;
    const a = await client(101, {
      start_param: "src_lux",
      bot_started_at: new Date(Date.now() - 5 * 864e5),
    });
    const b = await client(102, {
      start_param: "src_lux",
      bot_started_at: new Date(Date.now() - 4 * 864e5),
    });
    await client(103, { start_param: null, bot_started_at: new Date() });
    const campaignId = await campaigns.createCampaign(
      { code: "lux", name: "Lux", channel: "tg_partner_channel", country: "RU" },
      OWNER,
    );
    await campaigns.addCampaignCost(
      { campaignId, spentOn: "2026-10-01", amountMinor: 600_000, currency: "RUB" },
      OWNER,
    );
    const leadA = await doneBooking(a, 101);
    await sql()`INSERT INTO club_payments (tg_user_id, plan, days, stars, charge_id) VALUES (102, 'month', 30, 1000, 'mkt1')`;
    await m.runMarketingPass();

    await campaigns.setBookingRevenue(
      { leadId: leadA, amountMinor: 1_000_000, currency: "RUB" },
      OWNER,
    );
    const rows = await reports.campaignReport({ exact: true });
    const lux = rows.find((r) => r.campaignId === campaignId)!;
    expect(lux.people).toBe(2);
    expect(lux.newPaying).toBe(2);
    expect(lux.bookings).toBe(1);
    expect(lux.accessPayments).toBe(1);
    expect(lux.spend).toEqual({ RUB: 600_000 });
    expect(lux.cac).toEqual({ RUB: 300_000 });
    expect(lux.margin).toEqual({ RUB: 400_000, XTR: 1000 });
    expect(lux.missingRevenue).toBe(0);

    // A manager sees small groups as hidden.
    const hidden = (await reports.campaignReport({ exact: false })).find(
      (r) => r.campaignId === campaignId,
    )!;
    expect(hidden.people).toBeNull();

    // Reopening the request removes it from the numbers.
    await db.updateLeadStatus(leadA, "in_progress");
    await m.runMarketingPass();
    const again = (await reports.campaignReport({ exact: true })).find(
      (r) => r.campaignId === campaignId,
    )!;
    expect(again.bookings).toBe(0);
    expect(b).toBeTruthy();
  });

  it("never changes leads or payments while computing", async () => {
    const before = await sql()`SELECT id, status, outcome, client_id FROM leads ORDER BY id`;
    const pay = await sql()`SELECT * FROM club_payments ORDER BY id`;
    await m.runMarketingPass();
    expect(await sql()`SELECT id, status, outcome, client_id FROM leads ORDER BY id`).toEqual(
      before,
    );
    expect(await sql()`SELECT * FROM club_payments ORDER BY id`).toEqual(pay);
  });

  it("queues a duplicate candidate for a shared phone and never merges", async () => {
    const x = await client(null, { phones: ["+7 999 000-11-22"] });
    const y = await client(201, { phones: ["89990001122"] });
    await m.runMarketingPass();
    const list = await identity.listMergeCandidates();
    const pair = list.find((c) => [c.a.id, c.b.id].sort().join() === [x, y].sort().join());
    expect(pair?.reason).toBe("phone");
    const [n] = await sql()<
      { n: number }[]
    >`SELECT COUNT(*)::int AS n FROM clients WHERE id IN (${x}, ${y})`;
    expect(n.n).toBe(2);
    expect(await identity.decideMergeCandidate(pair!.id, "rejected", OWNER)).toBe(true);
    await m.runMarketingPass();
    expect((await identity.listMergeCandidates()).some((c) => c.id === pair!.id)).toBe(false);
    const [enc] = await sql()<{ value_enc: Buffer }[]>`
      SELECT value_enc FROM mkt_identities WHERE client_id = ${x} AND kind = 'phone'`;
    expect(enc.value_enc.toString("latin1")).not.toContain("9990001122");
  });

  it("allows contact only after consent with proof and blocks after withdrawal", async () => {
    const c = await client(301, { start_param: "src_lux", bot_started_at: new Date() });
    await m.runMarketingPass();
    expect((await consent.canContact(c, "tg_bot", "RU")).ok).toBe(false);
    await expect(
      consent.recordConsent({
        clientId: c,
        channel: "tg_bot",
        action: "granted",
        evidence: "",
        actor: OWNER,
      }),
    ).rejects.toThrow("CONSENT_EVIDENCE_REQUIRED");
    await consent.recordConsent({
      clientId: c,
      channel: "tg_bot",
      action: "granted",
      evidence: "chat 18.10: да",
      actor: OWNER,
    });
    expect(await consent.canContact(c, "tg_bot", "RU")).toEqual({ ok: true });
    await m.setChannelPolicy(
      { channel: "tg_bot_message", country: "RU", status: "blocked" },
      OWNER,
    );
    expect((await consent.canContact(c, "tg_bot", "RU")).ok).toBe(false);
    await m.setChannelPolicy(
      { channel: "tg_bot_message", country: "RU", status: "allowed" },
      OWNER,
    );
    await consent.recordConsent({
      clientId: c,
      channel: "tg_bot",
      action: "withdrawn",
      evidence: "просил",
      actor: OWNER,
    });
    expect((await consent.canContact(c, "tg_bot", "RU")).ok).toBe(false);
  });

  it("keeps the stop-list entry after the card is erased", async () => {
    const c = await client(401, { phones: ["+79995554433"] });
    await consent.suppressClient(c, "erased", OWNER);
    const { eraseClient } = await import("@/server/crm");
    await eraseClient(c);
    const res = await quarantine.createImportBatch({
      source: "old_crm",
      basis: "свои клиенты",
      rows: [
        { name: "a", phones: ["8 999 555 44 33"] },
        { name: "b", phones: ["+79990000000"] },
      ],
      actor: OWNER,
    });
    expect(res).toMatchObject({ status: "quarantined", stored: 1, suppressed: 1 });
  });

  it("stores nothing from a forbidden source and expires undecided batches", async () => {
    const { ensureSource, setSourceStatus } = await import("./sources");
    const src = await ensureSource("bought_list", "import");
    await setSourceStatus(src.id, "forbidden", OWNER);
    const res = await quarantine.createImportBatch({
      source: "bought_list",
      basis: "купили",
      rows: [{ phones: ["+79991112233"] }],
      actor: OWNER,
    });
    expect(res).toMatchObject({ status: "rejected", stored: 0, suppressed: 1 });
    const [q] = await sql()<
      { n: number }[]
    >`SELECT COUNT(*)::int AS n FROM mkt_quarantine WHERE batch_id = ${res.batchId}`;
    expect(q.n).toBe(0);

    const ok = await quarantine.createImportBatch({
      source: "old_crm",
      basis: "свои клиенты",
      rows: [{ phones: ["+79998887766"] }],
      actor: OWNER,
    });
    await sql()`UPDATE mkt_import_batches SET expires_at = now() - interval '1 minute' WHERE id = ${ok.batchId}`;
    await m.purgeMarketing();
    const [b] = await sql()<
      { status: string }[]
    >`SELECT status FROM mkt_import_batches WHERE id = ${ok.batchId}`;
    expect(b.status).toBe("expired");
    const [left] = await sql()<
      { n: number }[]
    >`SELECT COUNT(*)::int AS n FROM mkt_quarantine WHERE batch_id = ${ok.batchId}`;
    expect(left.n).toBe(0);
  });

  it("refuses campaigns on banned platforms", async () => {
    await expect(
      campaigns.createCampaign(
        { code: "wa", name: "WA", channel: "whatsapp_business", country: "RU" },
        OWNER,
      ),
    ).rejects.toThrow(/WhatsApp/);
    await expect(
      campaigns.createCampaign(
        { code: "ga", name: "GA", channel: "google_ads", country: "RU" },
        OWNER,
      ),
    ).rejects.toThrow(/Google/);
  });

  it("marks the old news toggle as needing reconfirmation, not consent", async () => {
    const c = await client(501, {
      notify_news: true,
      start_param: "src_lux",
      bot_started_at: new Date(),
    });
    await m.runMarketingPass();
    expect((await consent.consentState(c, "tg_bot")).action).toBe("reconfirm_needed");
    expect((await consent.canContact(c, "tg_bot", "RU")).ok).toBe(false);
  });

  it("refuses to switch on without encryption keys", async () => {
    const keys = process.env.MKT_PII_KEYS;
    delete process.env.MKT_PII_KEYS;
    await expect(m.setMarketingEnabled(true, OWNER)).rejects.toThrow("MKT_PII_KEYS_MISSING");
    process.env.MKT_PII_KEYS = keys;
  });
});
