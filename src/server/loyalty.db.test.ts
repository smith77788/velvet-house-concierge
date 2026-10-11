import { beforeAll, describe, expect, it } from "vitest";

// Real Postgres only when TEST_DATABASE_URL is set (tables are dropped first).
const url = process.env.TEST_DATABASE_URL;

describe.skipIf(!url)("referrals on Postgres", () => {
  let db: typeof import("./db");
  let loyalty: typeof import("./loyalty");

  beforeAll(async () => {
    process.env.DATABASE_URL = url;
    db = await import("./db");
    await db
      .sql()
      .unsafe(
        "DROP TABLE IF EXISTS loyalty_members, reviews, message_relay, client_messages, client_tasks, client_notes, client_events, crm_audit, leads, clients, photos, profiles, settings CASCADE",
      );
    loyalty = await import("./loyalty");
  });

  const lead = async (tg: number) => {
    const id = await db.insertLead({
      name: "Гость",
      city: "Москва",
      method: "telegram",
      contact: "@guest_name",
      locale: "ru",
      tg_user_id: tg,
    });
    return (await db.getLeadById(id))!;
  };

  it("links only a new guest, credits the friend once, and never twice for one request", async () => {
    const owner = await loyalty.ensureMember(1001);
    expect(await loyalty.acceptReferral(1001, owner.ref_code)).toBe("own_link");
    expect(await loyalty.acceptReferral(1002, "zzzzzzzz")).toBe("unknown_code");

    await lead(1003); // already asked us before
    expect(await loyalty.acceptReferral(1003, owner.ref_code)).toBe("not_new");

    expect(await loyalty.acceptReferral(1002, owner.ref_code)).toBe("linked");
    expect(await loyalty.acceptReferral(1002, owner.ref_code)).toBe("not_new");

    const first = await lead(1002);
    expect(await loyalty.countFulfilled(first)).toEqual({ referrer: 1001 });
    // Reopened and closed again: not counted twice.
    expect(await loyalty.countFulfilled(first)).toEqual({ referrer: null });
    // A second request of the friend raises their status but not the referrer's again.
    expect(await loyalty.countFulfilled(await lead(1002))).toEqual({ referrer: null });

    const friend = await loyalty.loyaltyState(1002, "ru");
    expect(friend).toMatchObject({ visits: 2, referrals: 0, level: "silver" });
    const me = await loyalty.loyaltyState(1001, "en");
    expect(me).toMatchObject({ visits: 0, referrals: 1, level: "silver", next: { need: 2 } });
    expect(await loyalty.loyaltyBadge(1001)).toBe("🎖 Silver · впервые · привёл друзей: 1");
    expect(await loyalty.loyaltyBadge(1002)).toMatch(/визитов: 2 · пришёл по рекомендации/);
    expect(await loyalty.loyaltyBadge(9999)).toBeNull();
  });

  it("does not treat a long-time bot user as a new guest", async () => {
    const crm = await import("./crm");
    await crm.ensureCrmSchema();
    const owner = await loyalty.ensureMember(1001);
    await db.sql()`INSERT INTO clients (tg_user_id, first_seen_at) VALUES (2001, now() - interval '1 day'), (2002, now())`;
    expect(await loyalty.acceptReferral(2001, owner.ref_code)).toBe("not_new");
    // Just opened the bot via the link (the CRM records them a moment earlier).
    expect(await loyalty.acceptReferral(2002, owner.ref_code)).toBe("linked");
  });

  it("keeps statuses when old requests are deleted", async () => {
    await db.sql()`DELETE FROM leads`;
    expect((await loyalty.loyaltyState(1002)).visits).toBe(2);
  });
});
