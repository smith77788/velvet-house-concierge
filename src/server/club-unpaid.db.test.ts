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
    await sql()`DROP TABLE IF EXISTS club_manual_orders, club_access CASCADE`;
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
});
