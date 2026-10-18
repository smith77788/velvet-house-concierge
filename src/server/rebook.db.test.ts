import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { freshDatabase } from "@/test-utils/fresh-db";

// "Book again" invitation two weeks after a completed request, against a real
// Postgres. Telegram is stubbed: only the bot calls are recorded.

const BASE = process.env.TEST_DATABASE_URL;

describe.skipIf(!BASE)("rebook invitation (real DB)", () => {
  let sql: typeof import("./db").sql;
  let reminders: typeof import("./reminders");
  const sent: Array<{ chat_id: number; text: string; reply_markup?: unknown }> = [];
  // 13:00 in Moscow: inside guest hours.
  const now = new Date("2026-10-12T10:00:00Z");

  beforeAll(async () => {
    process.env.DATABASE_URL = await freshDatabase(BASE!, "rebook");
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
    reminders = await import("./reminders");
    await reminders.ensureReminderSchema();
    await (await import("./crm")).ensureCrmSchema();
  });

  afterAll(async () => {
    vi.unstubAllGlobals();
    await sql().end();
  });

  it("invites once, only after two weeks and only guests who have not come back", async () => {
    const [p] = await sql()<{ id: string }[]>`
      INSERT INTO profiles (name, age, city_slug, status) VALUES ('Алиса', 24, 'moscow', 'published')
      RETURNING id`;
    const lead = (tg: number, date: string | null, extra: Record<string, unknown> = {}) =>
      sql()`INSERT INTO leads ${sql()({
        profile_id: p.id,
        profile_name: "Алиса",
        name: "Гость",
        city: "Москва",
        date,
        tg_user_id: tg,
        status: "closed",
        created_at: new Date("2026-09-20T10:00:00Z"),
        ...extra,
      })}`;
    await lead(1, "2026-09-27"); // 15 days ago: due
    await lead(2, "2026-09-27"); // came back with a new request: skip
    await lead(2, null, { status: "new", created_at: new Date("2026-10-01T10:00:00Z") });
    await lead(3, "2026-10-09"); // too fresh
    await lead(4, "2026-09-27"); // opted out of bot messages
    await sql()`INSERT INTO clients (tg_user_id, notify_status) VALUES (4, false)`;
    // Free-text date that is not a real day: must not break the whole pass.
    await lead(5, "2026-02-30", { created_at: new Date("2026-02-01T10:00:00Z") });

    await reminders.runReminders(now);
    const invites = sent.filter((m) => /Повторить/.test(JSON.stringify(m.reply_markup ?? "")));
    expect(invites.map((m) => m.chat_id)).toEqual([1]);
    expect(invites[0].text).toContain("Алиса");
    expect(JSON.stringify(invites[0].reply_markup)).toContain(
      `https://app.example.com/book/${p.id}`,
    );

    sent.length = 0;
    await reminders.runReminders(now);
    expect(sent.filter((m) => /не забыли|сохранена/.test(m.text))).toEqual([]);
    expect(sent.filter((m) => /Повторить/.test(JSON.stringify(m.reply_markup ?? "")))).toEqual([]);
  });

  it("tells a guest waiting over 30 minutes that the request is not lost, once", async () => {
    sent.length = 0;
    const at = (min: number) => new Date(now.getTime() - min * 60_000);
    const lead = (tg: number, min: number) =>
      sql()`INSERT INTO leads ${sql()({
        name: "Гость",
        city: "Москва",
        tg_user_id: tg,
        status: "new",
        created_at: at(min),
      })}`;
    await lead(10, 40); // due
    await lead(11, 10); // too fresh
    await lead(12, 200); // old backlog: not re-announced
    await reminders.runReminders(now);
    const waits = sent.filter((m) => /не забыли/.test(m.text));
    expect(waits.map((m) => m.chat_id)).toEqual([10]);
    sent.length = 0;
    await reminders.runReminders(now);
    expect(sent.filter((m) => /не забыли/.test(m.text))).toEqual([]);
  });
});
