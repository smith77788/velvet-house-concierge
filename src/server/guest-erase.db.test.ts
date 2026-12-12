import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { freshDatabase } from "@/test-utils/fresh-db";

// A guest's own "delete me" (bot /forget, app account deletion), against a
// real Postgres ("<name>_guest_erase") with every feature's tables created.

const BASE = process.env.TEST_DATABASE_URL;

// Tables with a guest's Telegram id that erasure leaves alone on purpose.
// A new table with `tg_user_id` must be added either here (with a reason) or
// to GUEST_ERASE_TABLES, or this test fails.
const KEPT: Record<string, string> = {
  leads: "deleted row by row by eraseGuest itself",
  reviews: "kept published, unlinked and renamed to «Гость»",
  clients: "deleted with the card by eraseClient",
  club_access: "access the guest paid for",
  club_access_log: "accounting",
  club_checkout_intents: "accounting",
  club_crypto_invoices: "accounting",
  club_manual_orders: "accounting",
  club_payment_parts: "accounting",
  club_payments: "accounting",
  club_promo_claims: "promo abuse guard",
  club_promo_uses: "promo abuse guard",
  listing_payments: "accounting",
  contact_reveals: "daily anti-abuse allowance",
  model_chat_active: "cleared by eraseClientChats",
  partners: "a model's or agency's own account, not a guest's",
  photo_submissions: "a model's uploads",
  profile_representatives: "a model's or agency's own account",
  profile_video_checks: "a model's verification",
  privacy_erase_receipts: "the proof that an erase happened",
  staff: "a manager, not a guest",
};

describe.skipIf(!BASE)("guest erasure (real DB)", () => {
  let sql: typeof import("./db").sql;
  let erase: typeof import("./guest-erase");

  beforeAll(async () => {
    process.env.DATABASE_URL = await freshDatabase(BASE!, "guest_erase");
    ({ sql } = await import("./db"));
    erase = await import("./guest-erase");
    await (await import("./schema")).ensureAllSchemas();
    await (await import("./welcome")).ensureWelcomeSchema();
    await (await import("./form-followup")).ensureFollowupSchema();
    await (await import("./profile-alerts")).ensureAlertSchema();
    await (await import("./concierge-memory")).ensureConciergeMemorySchema();
  });

  afterAll(async () => {
    await sql().end();
  });

  it("covers every table that holds a guest's Telegram id", async () => {
    const rows = await sql()<{ table_name: string }[]>`
      SELECT DISTINCT c.table_name FROM information_schema.columns c
      JOIN information_schema.tables t
        ON t.table_name = c.table_name AND t.table_schema = c.table_schema
      WHERE c.table_schema = current_schema() AND c.column_name = 'tg_user_id'
        AND t.table_type = 'BASE TABLE'`;
    const covered = new Set<string>([...erase.GUEST_ERASE_TABLES, ...Object.keys(KEPT)]);
    expect(rows.map((r) => r.table_name).filter((name) => !covered.has(name))).toEqual([]);
  });

  it("removes requests without a card, alerts, follow-ups and loyalty; unlinks reviews", async () => {
    const GUEST = 880_001;
    const FRIEND = 880_002;
    await sql()`INSERT INTO leads ${sql()({ name: "Гость", tg_user_id: GUEST, status: "new" })}`;
    await sql()`INSERT INTO profile_alerts (tg_user_id, city) VALUES (${GUEST}, 'moscow')`;
    await sql()`INSERT INTO welcome_series (tg_user_id) VALUES (${GUEST})`;
    await sql()`INSERT INTO form_followups (tg_user_id) VALUES (${GUEST})`;
    await sql()`INSERT INTO loyalty_members (tg_user_id, ref_code) VALUES (${GUEST}, 'g1')`;
    await sql()`
      INSERT INTO loyalty_members (tg_user_id, ref_code, referred_by) VALUES (${FRIEND}, 'f1', ${GUEST})`;
    await sql()`
      INSERT INTO reviews (tg_user_id, author, rating, text, locale)
      VALUES (${GUEST}, 'Иван', 5, 'Всё отлично', 'ru')`;

    const result = await erase.eraseGuest(GUEST);
    expect(result).toMatchObject({ leads: 1, existed: true });

    for (const table of [
      "leads",
      "profile_alerts",
      "welcome_series",
      "form_followups",
      "loyalty_members",
    ]) {
      const [{ n }] = await sql()<{ n: number }[]>`
        SELECT COUNT(*)::int AS n FROM ${sql()(table)} WHERE tg_user_id = ${GUEST}`;
      expect(n, table).toBe(0);
    }
    const [friend] = await sql()<{ referred_by: string | null }[]>`
      SELECT referred_by FROM loyalty_members WHERE tg_user_id = ${FRIEND}`;
    expect(friend.referred_by).toBeNull();
    const [review] = await sql()<{ tg_user_id: string | null; author: string; text: string }[]>`
      SELECT tg_user_id, author, text FROM reviews WHERE text = 'Всё отлично'`;
    expect(review).toMatchObject({ tg_user_id: null, author: "Гость", text: "Всё отлично" });
  });

  it("removes reachability held about the guest across bots without erasing other guests", async () => {
    const GUEST = 880_003;
    const OTHER = 880_004;
    await sql()`
      INSERT INTO bot_chat_reachability (bot_id, tg_user_id, state, observed_at, blocked_at, source)
      VALUES (1, ${GUEST}, 'blocked', now(), now(), 'synthetic'),
             (2, ${GUEST}, 'active', now(), NULL, 'synthetic'),
             (1, ${OTHER}, 'blocked', now(), now(), 'synthetic'),
             (2, ${OTHER}, 'active', now(), NULL, 'synthetic')`;

    await erase.eraseGuest(GUEST);
    const rows = await sql()<{ bot_id: string; tg_user_id: string; state: string }[]>`
      SELECT bot_id, tg_user_id, state FROM bot_chat_reachability
      WHERE tg_user_id IN (${GUEST}, ${OTHER}) ORDER BY tg_user_id, bot_id`;
    expect(rows).toEqual([
      { bot_id: "1", tg_user_id: String(OTHER), state: "blocked" },
      { bot_id: "2", tg_user_id: String(OTHER), state: "active" },
    ]);
  });

  it("is harmless for someone with nothing stored", async () => {
    expect(await erase.eraseGuest(880_099)).toEqual({ leads: 0, chats: 0, existed: false });
  });
});
