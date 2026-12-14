import { afterAll, beforeAll, describe, expect, it } from "vitest";
import postgres from "postgres";
import { freshDatabase } from "@/test-utils/fresh-db";

// A guest's contact is sealed in the database with DATA_KEY: a raw dump shows
// only ciphertext, while managers, the duplicate guard, the risk check and the
// background migration keep working. Against a real Postgres.

const BASE = process.env.TEST_DATABASE_URL;

describe.skipIf(!BASE)("sealed lead contacts (real DB)", () => {
  let url: string;
  let raw: postgres.Sql;
  let db: typeof import("./db");
  let risk: typeof import("./lead-risk");

  const lead = (contact: string, extra: Record<string, unknown> = {}) => ({
    name: "Гость",
    city: "moscow",
    method: "phone",
    contact,
    locale: "ru",
    tg_user_id: 7001,
    ...extra,
  });

  beforeAll(async () => {
    url = await freshDatabase(BASE!, "lead_contact_seal");
    process.env.DATABASE_URL = url;
    process.env.DATA_KEY = "d".repeat(44);
    raw = postgres(url, { max: 1, onnotice: () => {} });
    db = await import("./db");
    risk = await import("./lead-risk");
    await db.ensureSchema();
  });

  afterAll(async () => {
    delete process.env.DATA_KEY;
    await raw.end();
    await db.closeDb();
  });

  it("stores ciphertext and gives managers the plain contact", async () => {
    const id = await db.insertLead(lead("+7 (999) 123-45-67"));
    const [stored] = await raw<{ contact: string; contact_key: string | null }[]>`
      SELECT contact, contact_key FROM leads WHERE id = ${id}`;
    expect(stored.contact).toMatch(/^enc1:/);
    expect(stored.contact).not.toContain("999");
    expect(stored.contact_key).toBeTruthy();
    const [read] = await db.sql()<
      { contact: string }[]
    >`SELECT contact FROM leads WHERE id = ${id}`;
    expect(read.contact).toBe("+7 (999) 123-45-67");
  });

  it("still recognises a double tap on «send» with a sealed contact", async () => {
    const l = lead("@double_tap", { method: "telegram", tg_user_id: 7002 });
    const id = await db.insertLead(l);
    expect(await db.findRecentDuplicateLead(l)).toBe(id);
    expect(await db.findRecentDuplicateLead({ ...l, contact: "@someone_else" })).toBeNull();
  });

  it("finds earlier requests with the same phone written another way", async () => {
    const facts = await risk.leadRiskFacts({
      method: "whatsapp",
      contact: "8 999 123 45 67",
      tgUserId: 7999,
    });
    expect(facts.otherAccounts).toBe(1);
  });

  it("seals contacts written before the key was set, once", async () => {
    const [old] = await raw<{ id: string }[]>`
      INSERT INTO leads (name, city, method, contact, locale)
      VALUES ('Гость', 'moscow', 'email', 'old@guest.ru', 'ru') RETURNING id`;
    expect(await db.sealLeadContacts()).toBeGreaterThanOrEqual(1);
    const [stored] = await raw<{ contact: string; contact_key: string | null }[]>`
      SELECT contact, contact_key FROM leads WHERE id = ${old.id}`;
    expect(stored.contact).toMatch(/^enc1:/);
    expect(stored.contact_key).toBeTruthy();
    expect(await db.sealLeadContacts()).toBe(0);
    const [read] = await db.sql()<
      { contact: string }[]
    >`SELECT contact FROM leads WHERE id = ${old.id}`;
    expect(read.contact).toBe("old@guest.ru");
  });
});
