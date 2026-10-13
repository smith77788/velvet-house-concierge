import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { freshDatabase } from "@/test-utils/fresh-db";

// "New in your city" against a real Postgres. Telegram is stubbed.

const BASE = process.env.TEST_DATABASE_URL;

describe.skipIf(!BASE)("new profiles in the guest's city (real DB)", () => {
  let sql: typeof import("./db").sql;
  let mod: typeof import("./new-in-city");
  const sent: Array<{ chat_id: number; text: string; reply_markup?: unknown }> = [];
  // 13:00 in Moscow: inside guest hours.
  const now = new Date("2026-10-12T10:00:00Z");
  const daysAgo = (n: number) => new Date(now.getTime() - n * 86_400_000);

  beforeAll(async () => {
    process.env.DATABASE_URL = await freshDatabase(BASE!, "new_in_city");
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
    mod = await import("./new-in-city");
    await (await import("./crm")).ensureCrmSchema();
  });

  afterAll(async () => {
    vi.unstubAllGlobals();
    await sql().end();
  });

  const profile = async (name: string, extra: Record<string, unknown> = {}) => {
    const [p] = await sql()<{ id: string }[]>`
      INSERT INTO profiles ${sql()({ name, age: 25, city_slug: "moscow", status: "published", created_at: daysAgo(30), ...extra })}
      RETURNING id`;
    return p.id;
  };
  const lead = (tg: number, profileId: string, created: Date, locale = "ru") =>
    sql()`INSERT INTO leads ${sql()({ profile_id: profileId, profile_name: "x", name: "Гость", tg_user_id: tg, created_at: created, locale })}`;

  it("tells returning guests once a week, only about their city and new faces", async () => {
    const old = await profile("Алиса");
    const dubaiOld = await profile("Дана", { city_slug: "dubai" });
    const fresh = await profile("Вера", {
      created_at: daysAgo(1),
      price_from: 30000,
      price_currency: "RUB",
      price_unit: "2h",
    });
    await profile("Галя", { created_at: daysAgo(1), private: true });
    await profile("Ева", { created_at: daysAgo(1), city_slug: "dubai", status: "draft" });

    await lead(1, old, daysAgo(20)); // Moscow guest: due
    await lead(2, dubaiOld, daysAgo(20)); // other city: skip
    await lead(3, old, daysAgo(20)); // already asked for Вера: skip
    await lead(3, fresh, daysAgo(1));
    await lead(4, old, daysAgo(20)); // opted out
    await sql()`INSERT INTO clients (tg_user_id, notify_status) VALUES (4, false)`;
    await lead(5, old, daysAgo(400)); // too long ago

    expect(await mod.runNewInCity(now)).toBe(1);
    expect(sent.map((m) => m.chat_id)).toEqual([1]);
    expect(sent[0].text).toContain("Вера, 25 · от 30 000 ₽");
    expect(JSON.stringify(sent[0].reply_markup)).toContain(`/profiles/${fresh}`);

    // Same week: nothing more, even with another new profile.
    await profile("Ирина", { created_at: daysAgo(0) });
    expect(await mod.runNewInCity(now)).toBe(0);
  });

  it("stays quiet at night", async () => {
    expect(await mod.runNewInCity(new Date("2026-10-12T23:00:00Z"))).toBe(0);
  });
});
