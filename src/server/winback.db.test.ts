import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { freshDatabase } from "@/test-utils/fresh-db";

// One-time win-back against a real Postgres.

const BASE = process.env.TEST_DATABASE_URL;

describe.skipIf(!BASE)("win-back (real DB)", () => {
  let db: typeof import("./db");
  let wb: typeof import("./winback");

  async function guest(id: number, awayDays: number, city = "moscow") {
    await db.sql()`
      INSERT INTO clients (tg_user_id, display_name, city, bot_started_at, last_seen_at)
      VALUES (${id}, ${`g${id}`}, ${city}, now() - make_interval(days => ${awayDays + 1}),
              now() - make_interval(days => ${awayDays}))`;
  }
  async function profile(name: string, city = "moscow") {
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
      status: "published",
      name,
      city_slug: city,
    });
    await db.addPhoto(id, `${name}.jpg`, 0);
  }
  const due = async () => (await wb.takeDueWinbacks()).map((d) => d.userId).sort();

  beforeAll(async () => {
    process.env.DATABASE_URL = await freshDatabase(BASE!, "winback");
    process.env.ADMIN_IDS = "1";
    db = await import("./db");
    await (await import("./crm")).ensureCrmSchema();
    wb = await import("./winback");
    await wb.ensureWinbackSchema();
  });

  afterAll(async () => {
    await db.sql().end();
  });

  it("writes once to people away for weeks when enough is new for them", async () => {
    await guest(1, 30); // admin
    await guest(10, 30); // due
    await guest(11, 3); // seen recently
    await guest(12, 30, "dubai"); // nothing new in Dubai
    await guest(13, 30); // sent a request
    await guest(14, 30); // tapped "Не присылать"
    await guest(15, 30); // already subscribed to /news
    for (const n of ["A", "B", "C"]) await profile(n);
    await profile("D", "dubai");
    await profile("Stale");
    await db.sql()`UPDATE profiles SET updated_at = now() - interval '31 days' WHERE name = 'Stale'`;
    await db.insertLead({
      name: "x",
      city: "moscow",
      method: "telegram",
      contact: "@x",
      locale: "ru",
      tg_user_id: 13,
    });
    await (await import("./welcome")).stopWelcome(14);
    await (await import("./profile-alerts")).subscribeAlerts(15);

    const got = await wb.takeDueWinbacks();
    expect(got.map((d) => d.userId)).toEqual([10]);
    expect(got[0]).toMatchObject({ city: "moscow", newCount: 3 });
    expect(got[0].profiles.map((p) => p.name).sort()).toEqual(["A", "B", "C"]);
    // Once per person, ever.
    await profile("E");
    expect(await due()).toEqual([]);
    expect(await wb.winbackStats()).toEqual({ sent: 1, requested: 0 });
  });

  it("can be switched off by the owner", async () => {
    await guest(20, 30);
    await db.setSetting(wb.WINBACK_SETTING, "0");
    expect(await due()).toEqual([]);
    await db.setSetting(wb.WINBACK_SETTING, "1");
    expect(await due()).toEqual([20]);
  });
});
