import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { freshDatabase } from "@/test-utils/fresh-db";

// "New profiles" alerts against a real Postgres.

const BASE = process.env.TEST_DATABASE_URL;

describe.skipIf(!BASE)("profile alerts (real DB)", () => {
  let db: typeof import("./db");
  let a: typeof import("./profile-alerts");

  const base = {
    age: 25,
    languages: ["ru"],
    interests: [],
    short_intro: "",
    bio: "",
    height_cm: null,
    availability: "available" as const,
    travel_available: false,
    featured: false,
    status: "published" as const,
  };
  async function profile(
    name: string,
    city: string,
    opts: { photo?: boolean; private?: boolean } = {},
  ) {
    const id = await db.insertProfile({ ...base, name, city_slug: city, private: !!opts.private });
    if (opts.photo !== false) await db.addPhoto(id, `${name}.jpg`, 0);
    return id;
  }
  const names = async () =>
    Object.fromEntries(
      (await a.takeDueAlerts()).map((d) => [d.userId, d.profiles.map((p) => p.name).sort()]),
    );

  beforeAll(async () => {
    process.env.DATABASE_URL = await freshDatabase(BASE!, "alerts");
    db = await import("./db");
    a = await import("./profile-alerts");
    await a.ensureAlertSchema();
    await db.sql()`INSERT INTO clients (tg_user_id, display_name, city) VALUES (1, 'a', 'moscow'), (2, 'b', '')`;
  });

  afterAll(async () => {
    await db.sql().end();
  });

  it("sends only to subscribers, only new open profiles with photos, once", async () => {
    await profile("Old", "moscow");
    await db.sql()`UPDATE profiles SET created_at = now() - interval '1 hour'`;
    expect(await a.subscribeAlerts(1)).toEqual({ city: "moscow" });
    await a.subscribeAlerts(2);
    expect(await names()).toEqual({});

    await profile("Anna", "moscow");
    await profile("Dina", "dubai");
    const stale = await profile("Stale", "moscow");
    await db.sql()`UPDATE profiles SET updated_at = now() - interval '31 days' WHERE id = ${stale}`;
    await profile("NoPhoto", "moscow", { photo: false });
    await profile("Closed", "moscow", { private: true });
    expect(await names()).toEqual({ 1: ["Anna"], 2: ["Anna", "Dina"] });

    // Within the gap: nothing, even with a newer profile.
    await profile("Bella", "moscow");
    expect(await names()).toEqual({});
    // After the gap: only what they haven't seen.
    await db.sql()`UPDATE profile_alerts SET last_sent_at = now() - interval '4 days'`;
    expect(await names()).toEqual({ 1: ["Bella"], 2: ["Bella"] });
  });

  it("stops on request and for people who blocked the bot", async () => {
    await profile("Vera", "moscow");
    await db.sql()`UPDATE profile_alerts SET last_sent_at = now() - interval '4 days'`;
    await a.stopAlerts(1);
    await db.sql()`UPDATE clients SET bot_blocked_at = now() WHERE tg_user_id = 2`;
    expect(await names()).toEqual({});
    expect(await a.alertsOn(1)).toBe(false);
    expect((await a.alertStats()).subscribed).toBe(1);
  });

  it("a city the guest picked themselves turns alerts back on for that city", async () => {
    await a.setAlertCity(1, "dubai");
    expect(await a.alertsOn(1)).toBe(true);
    await profile("Eva", "dubai");
    await profile("Fira", "moscow");
    await db.sql()`UPDATE profile_alerts SET last_sent_at = now() - interval '4 days' WHERE tg_user_id = 1`;
    // Dubai profiles they were not told about yet; Moscow no longer.
    expect((await names())[1]).toEqual(["Dina", "Eva"]);
  });
});
