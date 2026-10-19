import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { freshDatabase } from "@/test-utils/fresh-db";

// Stage 2 hooks into the live flows: touches from bot/app/site, safe linking
// of website requests, the stop list on erase and import, news consent from
// the guest's own switch, and approved quarantine batches reaching the CRM.

const BASE = process.env.TEST_DATABASE_URL;
const OWNER = { id: 1, name: "owner" };

describe.skipIf(!BASE)("marketing live hooks (real DB)", () => {
  let sql: typeof import("@/server/db").sql;
  let db: typeof import("@/server/db");
  let crm: typeof import("@/server/crm");
  let m: typeof import("./module");
  let touch: typeof import("./touch");
  let consent: typeof import("./consent");
  let quarantine: typeof import("./quarantine");

  const touches = async (clientId: string) =>
    sql()<{ code: string; surface: string }[]>`
      SELECT s.code, t.surface FROM mkt_source_touches t JOIN mkt_sources s ON s.id = t.source_id
      WHERE t.client_id = ${clientId} ORDER BY t.id`;

  beforeAll(async () => {
    process.env.DATABASE_URL = await freshDatabase(BASE!, "marketing_live");
    process.env.MKT_PII_KEYS = `1:${"k".repeat(40)}`;
    process.env.MKT_PII_PEPPER = "p".repeat(40);
    db = await import("@/server/db");
    ({ sql } = db);
    const { ensureMarketingSchema } = await import("./schema");
    await ensureMarketingSchema();
    crm = await import("@/server/crm");
    m = await import("./module");
    touch = await import("./touch");
    consent = await import("./consent");
    quarantine = await import("./quarantine");
  });

  afterAll(async () => {
    await sql().end();
  });

  it("records nothing while the module is off", async () => {
    await crm.trackTelegram({ id: 700 }, "bot_start", { startParam: "src_lux" });
    expect(await touch.recordTouch({ tgUserId: 700 }, "src_lux", "bot")).toBe(false);
    const id = (await crm.findClientIdByTg(700))!;
    expect(await touches(id)).toEqual([]);
  });

  it("records each arrival through a link, once a day per source", async () => {
    await m.setMarketingEnabled(true, OWNER);
    await crm.trackTelegram({ id: 701 }, "bot_start", { startParam: null });
    const id = (await crm.findClientIdByTg(701))!;
    expect(await touch.recordTouch({ tgUserId: 701 }, null, "bot")).toBe(true);
    expect(await touch.recordTouch({ tgUserId: 701 }, null, "bot")).toBe(false);
    expect(await touch.recordTouch({ tgUserId: 701 }, "src_newchan", "bot")).toBe(true);
    expect(await touch.recordTouch({ tgUserId: 701 }, "src_newchan", "bot")).toBe(false);
    expect(await touch.recordTouch({ tgUserId: 701 }, "p_" + "0".repeat(36), "mini_app")).toBe(
      true,
    );
    expect(await touches(id)).toEqual([
      { code: "tg_organic", surface: "bot" },
      { code: "newchan", surface: "bot" },
      { code: "shared_profile", surface: "mini_app" },
    ]);
    const [src] = await sql()<
      { status: string }[]
    >`SELECT status FROM mkt_sources WHERE code = 'newchan'`;
    expect(src.status).toBe("approved");
    // The hourly sync does not add a second "first" touch for this guest.
    await m.runMarketingPass();
    expect((await touches(id)).length).toBe(3);
  });

  it("credits a website request to the campaign it arrived with", async () => {
    const leadId = await db.insertLead({
      name: "Web",
      city: "moscow",
      method: "phone",
      contact: "+7 900 100-20-30",
      locale: "ru",
    });
    await crm.linkNewLead(leadId);
    expect(await touch.recordLeadTouch(leadId, "lux")).toBe(true);
    const [l] = await sql()<
      { client_id: string }[]
    >`SELECT client_id FROM leads WHERE id = ${leadId}`;
    expect(await touches(l.client_id)).toEqual([{ code: "lux", surface: "site" }]);
  });

  it("never attaches a typed phone to a signed-in Telegram guest's card while on", async () => {
    await crm.trackTelegram({ id: 702, username: "known_guest" }, "bot_start");
    const known = (await crm.findClientIdByTg(702))!;
    await sql()`UPDATE clients SET phones = '{79005556677}' WHERE id = ${known}`;
    const leadId = await db.insertLead({
      name: "Someone",
      city: "moscow",
      method: "phone",
      contact: "+7 900 555-66-77",
      locale: "ru",
    });
    await crm.linkNewLead(leadId);
    const [l] = await sql()<
      { client_id: string }[]
    >`SELECT client_id FROM leads WHERE id = ${leadId}`;
    expect(l.client_id).not.toBe(known);
    // …but the hourly pass offers the pair to a manager.
    await m.runMarketingPass();
    const [cand] = await sql()<{ n: number }[]>`
      SELECT COUNT(*)::int AS n FROM mkt_merge_candidates
      WHERE ${known} IN (client_a, client_b) AND ${l.client_id} IN (client_a, client_b)`;
    expect(cand.n).toBe(1);

    // A second website request with the same phone joins the website card.
    const again = await db.insertLead({
      name: "Someone",
      city: "moscow",
      method: "phone",
      contact: "+7 900 555-66-77",
      locale: "ru",
    });
    await crm.linkNewLead(again);
    const [l2] = await sql()<
      { client_id: string }[]
    >`SELECT client_id FROM leads WHERE id = ${again}`;
    expect(l2.client_id).toBe(l.client_id);
  });

  it("keeps the old linking when the module is off", async () => {
    await m.setMarketingEnabled(false, OWNER);
    const known = (await crm.findClientIdByTg(702))!;
    const leadId = await db.insertLead({
      name: "Someone",
      city: "moscow",
      method: "telegram",
      contact: "@known_guest",
      locale: "ru",
    });
    await crm.linkNewLead(leadId);
    const [l] = await sql()<
      { client_id: string }[]
    >`SELECT client_id FROM leads WHERE id = ${leadId}`;
    expect(l.client_id).toBe(known);
    await m.setMarketingEnabled(true, OWNER);
  });

  it("turns the guest's news switch into consent and its removal into withdrawal", async () => {
    await crm.trackTelegram({ id: 703 }, "bot_start", { startParam: "src_lux" });
    const id = (await crm.findClientIdByTg(703))!;
    await touch.recordTouch({ tgUserId: 703 }, "src_lux", "bot");
    await consent.recordNewsConsent(id, true);
    expect(await consent.canContact(id, "tg_bot", "RU")).toEqual({ ok: true });
    await consent.recordNewsConsent(id, false);
    expect((await consent.canContact(id, "tg_bot", "RU")).ok).toBe(false);
  });

  it("puts an erased guest on the stop list and the CRM import skips them", async () => {
    await crm.trackTelegram({ id: 704 }, "bot_start");
    const id = (await crm.findClientIdByTg(704))!;
    await sql()`UPDATE clients SET phones = '{79007778899}' WHERE id = ${id}`;
    await consent.suppressBeforeErase(id, OWNER);
    await crm.eraseClient(id);
    const res = await crm.importClients(
      ["Как обращаться", "Телефоны"],
      [
        ["Erased", "+7 900 777-88-99"],
        ["Fresh", "+7 900 111-22-33"],
      ],
      { dryRun: false, actor: "owner" },
    );
    expect(res.created).toBe(1);
    expect(res.errors.map((e) => e.error)).toEqual([
      "В стоп-листе: человек отказался или просил удалить данные",
    ]);
  });

  it("moves an approved quarantine batch into the CRM with its source", async () => {
    const batch = await quarantine.createImportBatch({
      source: "old_crm",
      basis: "наши клиенты из старой CRM",
      rows: [
        { name: "Old One", city: "Москва", phones: ["+7 901 000-00-01"] },
        { name: "Old Two", emails: ["two@example.com"] },
      ],
      actor: OWNER,
    });
    expect(batch.stored).toBe(2);
    const res = await quarantine.decideImportBatch(batch.batchId, "approved", OWNER);
    expect(res).toMatchObject({ ok: true, created: 2 });
    const rows = await sql()<{ display_name: string; source: string }[]>`
      SELECT display_name, source FROM clients WHERE display_name LIKE 'Old %' ORDER BY display_name`;
    expect(rows).toEqual([
      { display_name: "Old One", source: "old_crm" },
      { display_name: "Old Two", source: "old_crm" },
    ]);
    const [left] = await sql()<{ n: number }[]>`
      SELECT COUNT(*)::int AS n FROM mkt_quarantine WHERE batch_id = ${batch.batchId}`;
    expect(left.n).toBe(0);
    expect((await quarantine.decideImportBatch(batch.batchId, "approved", OWNER)).ok).toBe(false);
    // Reports credit them to the batch's source, not to "unknown".
    const { syncTouches } = await import("./sources");
    await syncTouches();
    const [one] = await sql()<
      { id: string }[]
    >`SELECT id FROM clients WHERE display_name = 'Old One'`;
    expect(await touches(one.id)).toEqual([{ code: "old_crm", surface: "import" }]);
  });

  it("never lets an outside list take over a signed-in guest's card", async () => {
    await crm.trackTelegram({ id: 706, username: "real_guest" }, "bot_start");
    const id = (await crm.findClientIdByTg(706))!;
    await sql()`UPDATE clients SET phones = '{+79005550001}', display_name = 'Real', city = ''
      WHERE id = ${id}`;
    const batch = await quarantine.createImportBatch({
      source: "partner_list",
      basis: "список партнёра",
      rows: [
        // Same phone, someone else's Telegram ID: would rebind the card.
        { name: "Impostor", phones: ["+7 900 555-00-01"], tg_user_id: 999_706 },
        // Same phone, no Telegram ID: a typed list may not edit a signed-in card.
        { name: "Renamed", city: "Сочи", phones: ["+7 900 555-00-01"] },
      ],
      actor: OWNER,
    });
    const res = await quarantine.decideImportBatch(batch.batchId, "approved", OWNER);
    expect(res.ok).toBe(true);
    const [card] = await sql()<{ tg_user_id: string; display_name: string; city: string | null }[]>`
      SELECT tg_user_id::text, display_name, city FROM clients WHERE id = ${id}`;
    expect(card).toEqual({ tg_user_id: "706", display_name: "Real", city: "" });
    expect(await crm.findClientIdByTg(999_706)).not.toBe(id);
  });

  it("does not rebind a Telegram card from the owner's own import either", async () => {
    await crm.trackTelegram({ id: 707 }, "bot_start");
    const id = (await crm.findClientIdByTg(707))!;
    await sql()`UPDATE clients SET phones = '{+79005550002}' WHERE id = ${id}`;
    const res = await crm.importClients(
      ["Как обращаться", "Телефоны", "Telegram ID"],
      [["Other", "+7 900 555-00-02", "999707"]],
      { dryRun: false, actor: "owner" },
    );
    expect(res.errors).toHaveLength(1);
    const [card] = await sql()<
      { tg: string }[]
    >`SELECT tg_user_id::text AS tg FROM clients WHERE id = ${id}`;
    expect(card.tg).toBe("707");
  });

  it("keeps honouring the stop list after the module is switched off", async () => {
    await crm.trackTelegram({ id: 708 }, "bot_start");
    const id = (await crm.findClientIdByTg(708))!;
    await sql()`UPDATE clients SET phones = '{+79005550003}' WHERE id = ${id}`;
    await consent.suppressBeforeErase(id, OWNER);
    await crm.eraseClient(id);
    await m.setMarketingEnabled(false, OWNER);
    try {
      const res = await crm.importClients(
        ["Как обращаться", "Телефоны"],
        [["Back again", "+7 900 555-00-03"]],
        { dryRun: false, actor: "owner" },
      );
      expect(res.created).toBe(0);
    } finally {
      await m.setMarketingEnabled(true, OWNER);
    }
  });

  it("refuses a campaign named after a built-in source", async () => {
    const { createCampaign } = await import("./campaigns");
    await expect(
      createCampaign({ code: "unknown", name: "x", channel: "seo", country: "RU" }, OWNER),
    ).rejects.toThrow(/занят системой/);
    const [u] = await sql()<
      { status: string }[]
    >`SELECT status FROM mkt_sources WHERE code = 'unknown'`;
    expect(u?.status ?? "quarantined").toBe("quarantined");
  });

  it("syncs past a bulk edit that gave more cards one timestamp than one pass reads", async () => {
    const { syncIdentities } = await import("./identity");
    while ((await syncIdentities()) > 0);
    await sql()`
      INSERT INTO clients (display_name, phones, created_at, updated_at, last_seen_at)
      SELECT 'Bulk ' || g, ARRAY['+7955' || lpad(g::text, 7, '0')],
        '2030-01-01T00:00:00.123456Z', '2030-01-01T00:00:00.123456Z', '2030-01-01T00:00:00.123456Z'
      FROM generate_series(1, 501) g`;
    for (let i = 0; i < 5 && (await syncIdentities()) > 0; i++);
    const [{ n }] = await sql()<{ n: number }[]>`
      SELECT COUNT(DISTINCT i.client_id)::int AS n FROM mkt_identities i
      JOIN clients c ON c.id = i.client_id WHERE c.display_name LIKE 'Bulk %'`;
    expect(n).toBe(501);
    await sql()`DELETE FROM clients WHERE display_name LIKE 'Bulk %'`;
  }, 60_000);

  it("a guest who blocks the bot again after opting in is stopped again", async () => {
    await crm.trackTelegram({ id: 709 }, "bot_start");
    const id = (await crm.findClientIdByTg(709))!;
    const t1 = new Date(Date.now() - 60_000);
    await sql()`UPDATE clients SET bot_blocked_at = ${t1} WHERE id = ${id}`;
    await m.syncSuppression();
    await sql()`UPDATE clients SET bot_blocked_at = NULL WHERE id = ${id}`;
    await consent.recordNewsConsent(id, true);
    const t3 = new Date(Date.now() + 1_000);
    await sql()`UPDATE clients SET bot_blocked_at = ${t3} WHERE id = ${id}`;
    await m.syncSuppression();
    const hits = await consent.suppressionFor(id);
    expect(hits.map((h) => h.reason)).toEqual(["bot_blocked"]);
    expect(hits[0].at.getTime()).toBeGreaterThanOrEqual(t3.getTime() - 1);
    // A second pass with nothing new keeps the date (no hourly re-dating).
    await m.syncSuppression();
    expect((await consent.suppressionFor(id))[0].at.getTime()).toBe(hits[0].at.getTime());
  });

  it("keeps the guest's Telegram ID out of the consent log", async () => {
    await crm.trackTelegram({ id: 710 }, "bot_start");
    const id = (await crm.findClientIdByTg(710))!;
    await consent.recordNewsConsent(id, true);
    const rows = await sql()<{ evidence: string }[]>`
      SELECT evidence FROM mkt_consent_events ORDER BY created_at DESC LIMIT 1`;
    expect(rows[0].evidence).not.toContain("710");
  });

  it("logs a manual merge", async () => {
    const [a] = await sql()<
      { id: string }[]
    >`INSERT INTO clients (display_name) VALUES ('A') RETURNING id`;
    const [b] = await sql()<
      { id: string }[]
    >`INSERT INTO clients (display_name) VALUES ('B') RETURNING id`;
    // B withdrew; after the merge that withdrawal belongs to A.
    await consent.recordNewsConsent(a.id, true);
    await consent.recordNewsConsent(b.id, false);
    await crm.mergeClients(a.id, b.id, "owner");
    const [log] = await sql()<{ actor: string }[]>`
      SELECT actor FROM mkt_merge_log WHERE target_id = ${a.id} AND source_id = ${b.id}`;
    expect(log.actor).toBe("owner");
    expect((await consent.consentState(a.id, "tg_bot")).action).toBe("withdrawn");
  });

  it("unsubscribes without erasing when the guest only wants fewer messages", async () => {
    await crm.trackTelegram({ id: 705 }, "bot_start", { startParam: "src_lux" });
    const id = (await crm.findClientIdByTg(705))!;
    await consent.recordNewsConsent(id, true);
    await sql()`UPDATE clients SET notify_news = true WHERE id = ${id}`;
    const { muteClient } = await import("./mute");
    await muteClient(705);
    const [c] = await sql()<
      { notify_news: boolean }[]
    >`SELECT notify_news FROM clients WHERE id = ${id}`;
    expect(c.notify_news).toBe(false);
    expect((await consent.consentState(id, "tg_bot")).action).toBe("withdrawn");
    const [w] = await sql()<{ stopped: boolean }[]>`
      SELECT stopped_at IS NOT NULL AS stopped FROM welcome_series WHERE tg_user_id = 705`;
    expect(w.stopped).toBe(true);
  });
});
