import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { freshDatabase } from "@/test-utils/fresh-db";

// "Profiles with a price and without" report: do priced profiles bring more
// requests per view? Against a real Postgres.

const BASE = process.env.TEST_DATABASE_URL;

describe.skipIf(!BASE)("price split report (real DB)", () => {
  let sql: typeof import("./db").sql;
  let analytics: typeof import("./analytics");

  beforeAll(async () => {
    process.env.DATABASE_URL = await freshDatabase(BASE!, "price_split");
    ({ sql } = await import("./db"));
    analytics = await import("./analytics");
    await analytics.ensureAnalyticsSchema();
    await (await import("./crm")).ensureCrmSchema();
  });

  afterAll(async () => {
    await sql().end();
  });

  it("splits views and requests by whether the profile shows a price", async () => {
    const profile = async (name: string, extra: Record<string, unknown>) => {
      const [p] = await sql()<{ id: string }[]>`
        INSERT INTO profiles ${sql()({ name, age: 24, city_slug: "moscow", status: "published", ...extra })}
        RETURNING id`;
      return p.id;
    };
    const priced = await profile("Алиса", {
      price_from: 30000,
      price_currency: "RUB",
      price_unit: "2h",
    });
    const plain = await profile("Вера", {});
    await profile("Черновик", { status: "draft", price_from: 10000 });
    await profile("Закрытая", { private: true });

    const view = (id: string, visit: string) =>
      sql()`INSERT INTO events (kind, visit, profile_id) VALUES ('profile_view', ${visit}, ${id})`;
    await view(priced, "a");
    await view(priced, "a"); // same visit counts once
    await view(priced, "b");
    await view(plain, "c");
    await view(plain, "d");
    await view(plain, "e");
    await sql()`INSERT INTO leads ${sql()({ profile_id: priced, profile_name: "Алиса", name: "Гость" })}`;

    const a = await analytics.getAnalytics(7);
    expect(a.priceSplit).toEqual({
      priced: { profiles: 1, views: 2, leads: 1 },
      unpriced: { profiles: 1, views: 3, leads: 0 },
    });
  });
});
