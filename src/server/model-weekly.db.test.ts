import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { freshDatabase } from "@/test-utils/fresh-db";

// Models' Monday report against a real Postgres.

const BASE = process.env.TEST_DATABASE_URL;

describe.skipIf(!BASE)("model weekly report (real DB)", () => {
  let db: typeof import("./db");
  let mw: typeof import("./model-weekly");

  async function profile(
    name: string,
    to: { chat?: number; owner?: number },
    status: "draft" | "published" = "published",
  ) {
    const id = await db.insertProfile({
      age: 25,
      languages: ["ru"],
      interests: [],
      short_intro: "",
      bio: "",
      height_cm: null,
      availability: "available",
      travel_available: false,
      featured: false,
      status,
      name,
      city_slug: "moscow",
    });
    await db.sql()`UPDATE profiles SET chat_tg_id = ${to.chat ?? null}, owner_tg_id = ${to.owner ?? null}
      WHERE id = ${id}`;
    return id;
  }
  const views = (id: string, n: number, daysAgo = 1) =>
    db.sql()`INSERT INTO events (kind, visit, profile_id, created_at)
      SELECT 'profile_view', 'v' || g, ${id}, now() - make_interval(days => ${daysAgo})
      FROM generate_series(1, ${n}) g`;

  beforeAll(async () => {
    process.env.DATABASE_URL = await freshDatabase(BASE!, "model_weekly");
    process.env.ADMIN_IDS = "1";
    db = await import("./db");
    mw = await import("./model-weekly");
    await mw.ensureModelWeeklySchema();
  });

  afterAll(async () => {
    await db.sql().end();
  });

  it("reports each person once a week, grouping an agency's profiles", async () => {
    const a = await profile("Anya", { chat: 100 });
    const b = await profile("Bella", { owner: 200 });
    const c = await profile("Cleo", { owner: 200 });
    await profile("Admin's", { owner: 1 });
    await profile("Hidden", { chat: 300 }, "draft");
    await views(a, 10);
    await views(a, 5, 9);
    await views(b, 3);
    await db.sql()`INSERT INTO profile_calendar_checks (profile_id) VALUES (${c})`;
    // Bella was placed by the agency itself and approved: a spot at the top is on offer.
    await db.sql()`UPDATE profiles SET moderation = 'approved' WHERE id = ${b}`;

    const got = await mw.takeDueModelWeeklies("2026-11-09");
    expect(got.map((d) => d.userId).sort()).toEqual([100, 200]);
    const anya = got.find((d) => d.userId === 100)!.profiles[0];
    expect(anya).toMatchObject({ name: "Anya", views: 10, viewsPrev: 5, cityRank: 1 });
    expect(anya.tips).toEqual(["photos", "calendar"]);
    const agency = got.find((d) => d.userId === 200)!.profiles;
    expect(agency.map((p) => p.name)).toEqual(["Bella", "Cleo"]);
    expect(agency[1].tips).toEqual(["photos", "agent"]);
    expect(agency.map((p) => p.canBoost)).toEqual([true, false]);
    expect(anya.canBoost).toBe(false);

    expect(await mw.takeDueModelWeeklies("2026-11-09")).toEqual([]);
    await mw.stopModelWeekly(100);
    expect((await mw.takeDueModelWeeklies("2026-11-16")).map((d) => d.userId)).toEqual([200]);
  });

  it("compares the price with similar profiles in the city", async () => {
    for (const [i, price] of [30_000, 30_000, 32_000, 28_000, 30_000].entries()) {
      const id = await profile(`Peer${i}`, {});
      await db.sql()`UPDATE profiles SET price_from = ${price}, price_currency = 'RUB', price_unit = 'hour'
        WHERE id = ${id}`;
    }
    const d = await profile("Dina", { chat: 400 });
    await db.sql()`UPDATE profiles SET price_from = 60000, price_currency = 'RUB', price_unit = 'hour'
      WHERE id = ${d}`;
    await views(d, 30);
    const got = (await mw.takeDueModelWeeklies("2026-11-09")).find((x) => x.userId === 400)!;
    expect(got.profiles[0].price).toEqual({ from: 60_000, median: 30_000, currency: "RUB" });
    expect(got.profiles[0].tips[0]).toBe("price");
  });

  it("can be switched off by the owner", async () => {
    await db.setSetting(mw.MODEL_WEEKLY_SETTING, "0");
    expect(await mw.takeDueModelWeeklies("2026-11-23")).toEqual([]);
    await db.setSetting(mw.MODEL_WEEKLY_SETTING, "1");
    expect((await mw.takeDueModelWeeklies("2026-11-23")).map((d) => d.userId).sort()).toEqual([
      200, 400,
    ]);
  });
});
