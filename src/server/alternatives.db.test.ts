import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { freshDatabase } from "@/test-utils/fresh-db";
import { addDays, todayKey } from "@/lib/calendar";

// A request for a booked or away model: the manager's card lists who is free
// in the same city that day. Against a real Postgres.

const BASE = process.env.TEST_DATABASE_URL;

describe.skipIf(!BASE)("alternatives for a booked profile (real DB)", () => {
  let sql: typeof import("./db").sql;
  let alt: typeof import("./alternatives");
  const day = addDays(todayKey(), 3);

  const sent: Array<{ chat_id: number; text: string; reply_markup?: unknown }> = [];

  beforeAll(async () => {
    process.env.DATABASE_URL = await freshDatabase(BASE!, "alternatives");
    process.env.BOT_TOKEN = "123:test";
    process.env.WEBAPP_URL = "https://app.example.com";
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_url: string, init?: { body?: string }) => {
        if (init?.body) sent.push(JSON.parse(init.body));
        return new Response(JSON.stringify({ ok: true, result: {} }), { status: 200 });
      }),
    );
    ({ sql } = await import("./db"));
    alt = await import("./alternatives");
    await (await import("./calendar")).ensureCalendarSchema();
  });

  afterAll(async () => {
    vi.unstubAllGlobals();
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
    const stale = await profile("Старая анкета");
    await sql()`UPDATE profiles SET updated_at = now() - interval '31 days' WHERE id = ${stale}`;

    const state = await alt.requestedProfileState(wanted, day);
    expect(state?.reason).toBe("busy");
    expect(state?.alternatives.map((a) => a.name)).toEqual(["Вера"]);
    const text = alt.formatAlternatives(state!, "https://app.example.com");
    expect(text).toContain("Анкета занята");
    expect(text).toContain(`https://app.example.com/profiles/${free}`);
    expect(text).toContain("от 30 000 ₽");

    // Free on another day: nothing to add.
    expect(await alt.requestedProfileState(wanted, addDays(day, 1))).toBeNull();

    // A stale requested profile must not produce a rebook or alternative link.
    await sql()`UPDATE profiles SET updated_at = now() - interval '31 days' WHERE id = ${wanted}`;
    expect(await alt.requestedProfileState(wanted, day)).toBeNull();
  });

  it("flags an away profile even without a date and handles no free match", async () => {
    const away = await profile("Ирина", { availability: "unavailable", city_slug: "sochi" });
    const state = await alt.requestedProfileState(away, null);
    expect(state).toMatchObject({ reason: "unavailable", alternatives: [] });
    expect(alt.formatAlternatives(state!)).toContain("предложите гостю другую дату");
    expect(await alt.requestedProfileState("not-a-uuid", day)).toBeNull();
  });

  it("sends the guest the free alternatives once, in their language", async () => {
    const wanted = await profile("Кира", { city_slug: "kazan" });
    await busy(wanted);
    const free = await profile("Лана", { city_slug: "kazan" });
    const [lead] = await sql()<{ id: string }[]>`
      INSERT INTO leads ${sql()({ profile_id: wanted, profile_name: "Кира", name: "Гость", date: day, tg_user_id: 77, locale: "ru" })}
      RETURNING id`;
    const [noTg] = await sql()<{ id: string }[]>`
      INSERT INTO leads ${sql()({ profile_id: wanted, profile_name: "Кира", name: "Гость", date: day })}
      RETURNING id`;

    sent.length = 0;
    expect(await alt.offerAlternatives(lead.id)).toBe("sent");
    expect(sent).toHaveLength(1);
    expect(sent[0].chat_id).toBe(77);
    expect(sent[0].text).toContain("Кира занята");
    const kb = JSON.stringify(sent[0].reply_markup);
    expect(kb).toContain(`/profiles/${free}`);
    expect(kb).toContain(`/book/${wanted}`);

    expect(await alt.offerAlternatives(lead.id)).toBe("already");
    expect(await alt.offerAlternatives(noTg.id)).toBe("no_guest");
    expect(sent).toHaveLength(1);
  });
});
