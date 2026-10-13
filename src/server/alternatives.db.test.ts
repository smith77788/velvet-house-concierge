import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { freshDatabase } from "@/test-utils/fresh-db";
import { addDays, todayKey } from "@/lib/calendar";

// A request for a booked or away model: the manager's card lists who is free
// in the same city that day. Against a real Postgres.

const BASE = process.env.TEST_DATABASE_URL;

describe.skipIf(!BASE)("alternatives for a booked profile (real DB)", () => {
  let sql: typeof import("./db").sql;
  let alt: typeof import("./alternatives");
  const day = addDays(todayKey(), 3);

  beforeAll(async () => {
    process.env.DATABASE_URL = await freshDatabase(BASE!, "alternatives");
    ({ sql } = await import("./db"));
    alt = await import("./alternatives");
    await (await import("./calendar")).ensureCalendarSchema();
  });

  afterAll(async () => {
    await sql().end();
  });

  const profile = async (name: string, extra: Record<string, unknown> = {}) => {
    const [p] = await sql()<{ id: string }[]>`
      INSERT INTO profiles ${sql()({ name, age: 25, city_slug: "moscow", status: "published", ...extra })}
      RETURNING id`;
    return p.id;
  };
  const busy = (id: string) =>
    sql()`INSERT INTO profile_busy_days (profile_id, day) VALUES (${id}, ${day}::date)`;

  it("lists free profiles in the same city when the requested one is booked", async () => {
    const wanted = await profile("Алиса");
    await busy(wanted);
    const free = await profile("Вера", {
      price_from: 30000,
      price_currency: "RUB",
      price_unit: "2h",
    });
    await busy(await profile("Галя"));
    await profile("Дина", { city_slug: "dubai" });
    await profile("Ева", { availability: "unavailable" });
    await profile("Жанна", { private: true });
    await profile("Зоя", { status: "draft" });

    const state = await alt.requestedProfileState(wanted, day);
    expect(state?.reason).toBe("busy");
    expect(state?.alternatives.map((a) => a.name)).toEqual(["Вера"]);
    const text = alt.formatAlternatives(state!, "https://app.example.com");
    expect(text).toContain("Анкета занята");
    expect(text).toContain(`https://app.example.com/profiles/${free}`);
    expect(text).toContain("от 30 000 ₽");

    // Free on another day: nothing to add.
    expect(await alt.requestedProfileState(wanted, addDays(day, 1))).toBeNull();
  });

  it("flags an away profile even without a date and handles no free match", async () => {
    const away = await profile("Ирина", { availability: "unavailable", city_slug: "sochi" });
    const state = await alt.requestedProfileState(away, null);
    expect(state).toMatchObject({ reason: "unavailable", alternatives: [] });
    expect(alt.formatAlternatives(state!)).toContain("предложите гостю другую дату");
    expect(await alt.requestedProfileState("not-a-uuid", day)).toBeNull();
  });
});
