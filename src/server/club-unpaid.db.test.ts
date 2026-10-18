import { afterAll, beforeAll, describe, expect, it } from "vitest";

// The one reminder for unpaid manual orders, against a real Postgres.
// Uses its own database "<name>_unpaid".

const BASE = process.env.TEST_DATABASE_URL;

describe.skipIf(!BASE)("unpaid order reminders (real DB)", () => {
  let club: typeof import("./club");
  let sql: typeof import("./db").sql;

  beforeAll(async () => {
    const url = new URL(BASE!);
    const name = `${url.pathname.slice(1) || "postgres"}_unpaid`;
    const postgres = (await import("postgres")).default;
    const admin = postgres(BASE!, { max: 1, onnotice: () => {} });
    const [exists] = await admin`SELECT 1 FROM pg_database WHERE datname = ${name}`;
    if (!exists) await admin.unsafe(`CREATE DATABASE "${name}"`);
    await admin.end();
    url.pathname = `/${name}`;
    process.env.DATABASE_URL = url.toString();
    ({ sql } = await import("./db"));
    await sql()`DROP TABLE IF EXISTS club_manual_orders, club_access, club_checkout_intents, club_payments CASCADE`;
    club = await import("./club");
    await club.ensureClubSchema();
  });

  afterAll(async () => {
    await sql().end();
  });

  const order = (user: number, ageHours: number, extra: Record<string, unknown> = {}) =>
    sql()`
      INSERT INTO club_manual_orders ${sql()({
        tg_user_id: user,
        plan: "month",
        scope: "all",
        method: "usdt",
        amount: "120 USDT",
        details: "TRC20: T...",
        created_at: new Date(Date.now() - ageHours * 3_600_000),
        ...extra,
      })}`;

  it("reminds once about an old unpaid order and skips the rest", async () => {
    await order(1, 3); // due
    await order(2, 1); // too fresh
    await order(3, 3, { receipt_at: new Date() }); // receipt already sent
    await order(4, 3, { status: "paid" });
    await order(5, 3); // paid with Stars after ordering
    await sql()`
      INSERT INTO club_access (tg_user_id, scope, expires_at)
      VALUES (5, 'all', now() + interval '30 days')`;
    const due = await club.takeUnpaidOrders();
    expect(due.map((o) => o.userId)).toEqual([1]);
    expect(await club.takeUnpaidOrders()).toEqual([]);
  });

  it("follows up once on an invoice left unpaid, not on one that was paid", async () => {
    const intent = (user: number, ageHours: number) =>
      sql()`
        INSERT INTO club_checkout_intents (tg_user_id, plan, scope, created_at)
        VALUES (${user}, 'year', 'all', ${new Date(Date.now() - ageHours * 3_600_000)})`;
    await intent(11, 2); // abandoned
    await intent(11, 3); // older intent of the same guest: one nudge only
    await intent(12, 0.5); // too fresh
    await intent(13, 2); // paid afterwards
    await sql()`
      INSERT INTO club_payments (tg_user_id, plan, days, stars, charge_id, scope)
      VALUES (13, 'year', 365, 1, 'c13', 'all')`;
    const due = await club.takeAbandonedCheckouts();
    expect(due.map((c) => [c.userId, c.plan.id, c.scope])).toEqual([[11, "year", "all"]]);
    await intent(11, 1.5);
    expect(await club.takeAbandonedCheckouts()).toEqual([]);
  });

  it("counts the 30-day funnel by people", async () => {
    const f = await club.getClubFunnel();
    expect(f.checkouts).toBe(3);
    expect(f.paidStars).toBe(1);
    expect(f.paidManual).toBe(1); // the paid order from the first test
    expect(f.buyers).toBe(2);
    expect(f.abandonedNudged).toBe(1);
  });

  it("reminds managers once about a receipt nobody checked", async () => {
    const at = (min: number) => new Date(Date.now() - min * 60_000);
    await order(21, 5, { receipt_at: at(45) }); // waiting too long
    await order(22, 5, { receipt_at: at(10) }); // still fresh
    await order(23, 5, { receipt_at: at(45), status: "paid" }); // already decided
    const due = await club.takeUncheckedReceipts();
    expect(due.map((o) => o.userId)).toEqual([21]);
    expect(await club.takeUncheckedReceipts()).toEqual([]);
  });

  it("tells the guest once that an unpaid order lapsed", async () => {
    const hoursAgo = (h: number) => new Date(Date.now() - h * 3_600_000);
    await order(31, 30, { expires_at: hoursAgo(5) }); // lapsed
    await order(32, 30, { expires_at: hoursAgo(5), receipt_at: hoursAgo(6) }); // had a receipt
    await order(33, 80, { expires_at: hoursAgo(60) }); // lapsed too long ago
    const due = await club.takeLapsedOrders();
    expect(due.map((o) => o.userId)).toEqual([31]);
    expect(await club.takeLapsedOrders()).toEqual([]);
  });

  it("sends one win-back note a week after access ended", async () => {
    await sql()`
      INSERT INTO club_access (tg_user_id, scope, expires_at, reminder_stage)
      VALUES (41, 'all', now() - interval '8 days', 2),
             (42, 'all', now() - interval '3 days', 2),
             (43, 'all', now() - interval '20 days', 2)`;
    const due = (await club.takeDueReminders()).filter((r) => r.kind === "winback");
    expect(due.map((r) => r.userId)).toEqual([41]);
    expect((await club.takeDueReminders()).filter((r) => r.kind === "winback")).toEqual([]);
  });

  it("lists pending orders for the web admin, receipts first, hashes shown", async () => {
    await order(51, 1, { receipt_at: new Date(), receipt_kind: "tx", receipt_file_id: "tx:abc" });
    const rows = await club.listPendingOrdersForAdmin();
    const mine = rows.find((r) => r.userId === 51)!;
    expect(mine).toMatchObject({ receiptKind: "tx", receiptRef: "abc" });
    // Orders with a receipt come before those without.
    const firstWithout = rows.findIndex((r) => !r.receiptAt);
    expect(rows.slice(firstWithout).every((r) => !r.receiptAt)).toBe(true);
    expect(rows.every((r) => r.status === "pending")).toBe(true);
    expect(await club.receiptFileId(mine.id)).toBeNull();
  });

  it("sums the last day for the owner's morning summary", async () => {
    const d = await club.getClubDigest();
    expect(d.starsPayments).toBe(1);
    expect(d.manualPaid).toBe(2); // the paid orders of users 4 and 23
    expect(d.waitingReceipts).toBeGreaterThan(0);
    const text = club.clubDigestText(d)!;
    expect(text).toContain("Оплат: 3");
    expect(text).toContain("Ждут проверки квитанции");
    expect(
      club.clubDigestText({
        ...d,
        starsPayments: 0,
        manualPaid: 0,
        waitingReceipts: 0,
        endingSoon: 0,
      }),
    ).toBeNull();
  });

  it("flags a receipt or hash already sent with another order", async () => {
    const add = async (user: number, status = "pending") => {
      const [r] = await sql()<{ id: string }[]>`
        INSERT INTO club_manual_orders ${sql()({
          tg_user_id: user,
          plan: "month",
          scope: "all",
          method: "usdt",
          amount: "120 USDT",
          details: "TRC20: T...",
          status,
        })} RETURNING id`;
      return r.id;
    };
    const paid = await add(20);
    await club.attachReceipt(paid, "file-a", "photo", "uniq-a");
    await sql()`UPDATE club_manual_orders SET status = 'paid' WHERE id = ${paid}`;
    const copy = await add(21);
    expect(await club.attachReceipt(copy, "file-b", "photo", "uniq-a")).toBe(true);
    const reuse = await club.findReceiptReuse(copy, "uniq-a");
    expect(reuse).toEqual([{ orderId: paid, userId: 20, status: "paid" }]);
    expect(club.receiptReuseWarning(reuse, "file")).toContain(club.orderCode(paid));
    expect(club.receiptReuseWarning(reuse, "file")).toContain("уже подтверждён");
    // A fresh receipt raises nothing.
    expect(await club.findReceiptReuse(copy, "uniq-new")).toEqual([]);
    expect(club.receiptReuseWarning([], "tx")).toBeNull();
  });
});
