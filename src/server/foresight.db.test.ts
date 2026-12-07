import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { freshDatabase } from "@/test-utils/fresh-db";
import { addDays } from "@/lib/calendar";

// «Вечер заранее» against a real Postgres: only guests who switched it on get
// an offer, once per habit day, with their usual model when she is free.

const BASE = process.env.TEST_DATABASE_URL;
const today = "2026-10-22"; // Thursday
const GUEST = 8181;
const OTHER = 8282;

describe.skipIf(!BASE)("evening ready the day before (real DB)", () => {
  let sql: typeof import("./db").sql;
  let fs: typeof import("./foresight");
  let diana = "";
  let stale = "";

  beforeAll(async () => {
    process.env.DATABASE_URL = await freshDatabase(BASE!, "foresight");
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response("{}", { status: 200 })),
    );
    const db = await import("./db");
    ({ sql } = db);
    fs = await import("./foresight");
    diana = await db.insertProfile({
      name: "Диана",
      age: 25,
      languages: ["ru"],
      interests: [],
      short_intro: "",
      bio: "",
      height_cm: null,
      availability: "available",
      travel_available: false,
      featured: false,
      city_slug: "moscow",
      status: "published",
    });
    stale = await db.insertProfile({
      name: "Старая",
      age: 25,
      languages: ["ru"],
      interests: [],
      short_intro: "",
      bio: "",
      height_cm: null,
      availability: "available",
      travel_available: false,
      featured: false,
      city_slug: "moscow",
      status: "published",
    });
    await sql()`UPDATE profiles SET updated_at = now() - interval '31 days' WHERE id = ${stale}`;
    await fs.ensureForesightSchema();
    for (const id of [GUEST, OTHER])
      for (const day of ["2026-10-16", "2026-10-09"])
        await sql()`
          INSERT INTO leads (profile_id, profile_name, name, city, date, duration, method, contact,
            tg_user_id, created_at)
          VALUES (${diana}, 'Диана', 'Гость', 'Москва', ${day}, '3 часа', 'telegram', '@g', ${id},
            ${day}::date)`;
  });

  afterAll(async () => {
    vi.unstubAllGlobals();
    await sql().end();
  });

  it("offers only to guests who switched it on, once per day", async () => {
    await fs.setForesight(GUEST, true, "ru");
    const offers = await fs.takeForesightOffers(today);
    expect(offers).toEqual([
      {
        tgUserId: GUEST,
        locale: "ru",
        habit: { day: addDays(today, 1), weekday: 4, profileId: diana, duration: "3h" },
        citySlug: "moscow",
        profile: { id: diana, name: "Диана" },
      },
    ]);
    expect(await fs.takeForesightOffers(today)).toEqual([]);
  });

  it("leaves the model out when she is busy, and stops when switched off", async () => {
    await sql()`UPDATE evening_foresight SET last_offered_day = NULL`;
    await sql()`INSERT INTO profile_busy_days (profile_id, day) VALUES (${diana}, ${addDays(today, 1)})`;
    const [o] = await fs.takeForesightOffers(today);
    expect(o.profile).toBeNull();
    await fs.setForesight(GUEST, false);
    await sql()`UPDATE evening_foresight SET last_offered_day = NULL`;
    expect(await fs.takeForesightOffers(today)).toEqual([]);
  });

  it("does not attach a stale usual model", async () => {
    await sql()`UPDATE leads SET profile_id = ${stale}, profile_name = 'Старая' WHERE tg_user_id = ${OTHER}`;
    await fs.setForesight(OTHER, true, "ru");
    const [offer] = await fs.takeForesightOffers(today);
    expect(offer.profile).toBeNull();
  });
});
