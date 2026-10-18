import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { freshDatabase } from "@/test-utils/fresh-db";

// Refunds of stacked payments, against a real Postgres ("<name>_club_refund").

const BASE = process.env.TEST_DATABASE_URL;
const DAY = 86_400_000;

describe.skipIf(!BASE)("club refunds (real DB)", () => {
  let club: typeof import("./club");
  let sql: typeof import("./db").sql;

  beforeAll(async () => {
    process.env.DATABASE_URL = await freshDatabase(BASE!, "club_refund");
    ({ sql } = await import("./db"));
    club = await import("./club");
    await club.ensureClubSchema();
  });

  afterAll(async () => {
    await sql().end();
  });

  const month = () => club.getPlan("month")!;
  const pay = (userId: number, chargeId: string) =>
    club.recordPayment({ userId, plan: month(), scope: "all", stars: 100, chargeId });
  const expiry = async (userId: number) => {
    const [row] = await sql()<{ expires_at: Date }[]>`
      SELECT expires_at FROM club_access WHERE tg_user_id = ${userId} AND scope = 'all'`;
    return new Date(row.expires_at).getTime();
  };

  it("removes every paid day when stacked payments are refunded oldest first", async () => {
    await pay(1, "a1");
    await pay(1, "b1");
    expect(await expiry(1)).toBeGreaterThan(Date.now() + 59 * DAY);
    expect(await club.markRefunded("a1")).toBe(true);
    expect(await expiry(1)).toBeLessThan(Date.now() + 31 * DAY);
    expect(await club.markRefunded("b1")).toBe(true);
    expect(await expiry(1)).toBeLessThanOrEqual(Date.now() + 1000);
  });

  it("keeps the earlier payment's days when only the newer one is refunded", async () => {
    await pay(2, "a2");
    await pay(2, "b2");
    expect(await club.markRefunded("b2")).toBe(true);
    const left = (await expiry(2)) - Date.now();
    expect(left).toBeGreaterThan(29 * DAY);
    expect(left).toBeLessThan(31 * DAY);
    expect(await club.markRefunded("b2")).toBe(false);
  });
});
