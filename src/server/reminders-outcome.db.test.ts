import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { freshDatabase } from "@/test-utils/fresh-db";

// "How did it end?" against a real Postgres: requests still in progress after
// their date get one question to the managers, with the closing buttons.

const BASE = process.env.TEST_DATABASE_URL;

describe.skipIf(!BASE)("outcome reminder (real DB)", () => {
  let sql: typeof import("./db").sql;
  let reminders: typeof import("./reminders");
  const sent: Array<{ chat_id: number; text: string; reply_markup?: unknown }> = [];
  // 13:00 in Moscow on Tuesday 20 October: inside the managers' hours.
  const now = new Date("2026-10-20T10:00:00Z");

  beforeAll(async () => {
    process.env.DATABASE_URL = await freshDatabase(BASE!, "reminders_outcome");
    process.env.BOT_TOKEN = "123:test";
    process.env.ADMIN_IDS = "999";
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_url: string, init?: { body?: string }) => {
        if (init?.body) sent.push(JSON.parse(init.body));
        return new Response(JSON.stringify({ ok: true, result: { message_id: 1 } }), {
          status: 200,
        });
      }),
    );
    ({ sql } = await import("./db"));
    reminders = await import("./reminders");
    await reminders.ensureReminderSchema();
  });

  afterAll(async () => {
    vi.unstubAllGlobals();
    await sql().end();
  });

  const lead = async (row: Record<string, unknown>) => {
    const [r] = await sql()<{ id: string }[]>`
      INSERT INTO leads ${sql()({
        name: "Гость",
        city: "Москва",
        status: "in_progress",
        created_at: new Date("2026-10-15T10:00:00Z"),
        ...row,
      })} RETURNING id`;
    return r.id;
  };

  it("asks once about requests whose date has passed, and only those", async () => {
    const yesterday = await lead({ profile_name: "Алиса", date: "2026-10-19" });
    const undated = await lead({ profile_name: "Вера", date: "на выходных" });
    await lead({ profile_name: "Сегодня", date: "2026-10-20" });
    await lead({ profile_name: "Давно", date: "2026-09-01" });
    await lead({ profile_name: "Закрыта", date: "2026-10-19", status: "closed" });
    // An impossible day in the right shape must not break the pass.
    await lead({ profile_name: "Неверная", date: "2026-02-30" });
    sent.length = 0;
    await reminders.runReminders(now);
    const asked = sent.filter((m) => m.chat_id === 999 && m.text.includes("Чем закончилась"));
    expect(asked.map((m) => m.text.match(/Анкета: <b>(.+?)<\/b>/)?.[1]).sort()).toEqual([
      "Алиса",
      "Вера",
    ]);
    const card = asked.find((m) => m.text.includes("Алиса"))!;
    expect(card.text).toContain("(вчера)");
    expect(JSON.stringify(card.reply_markup)).toContain(`lead:closed:${yesterday}`);
    expect(JSON.stringify(card.reply_markup)).toContain(`lead:lost:${yesterday}`);
    const [claimed] = await sql()<{ n: number }[]>`
      SELECT COUNT(*)::int AS n FROM lead_reminders WHERE kind = 'outcome' AND lead_id = ${undated}`;
    expect(claimed.n).toBe(1);

    sent.length = 0;
    await reminders.runReminders(now);
    expect(sent.some((m) => m.text.includes("Чем закончилась"))).toBe(false);
  });

  it("stays quiet at night", async () => {
    await lead({ profile_name: "Ночь", date: "2026-10-19" });
    sent.length = 0;
    await reminders.runReminders(new Date("2026-10-20T21:00:00Z"));
    expect(sent.some((m) => m.text.includes("Чем закончилась"))).toBe(false);
  });

  it("asks a second, last time two days later, then stops", async () => {
    const id = await lead({ profile_name: "Повтор", date: "2026-10-19" });
    await reminders.runReminders(now);
    const later = new Date(now.getTime() + 2 * 86_400_000 + 60_000);
    sent.length = 0;
    await reminders.runReminders(later);
    const last = sent.filter((m) => m.text.includes("Итог заявки так и не отмечен"));
    expect(last.map((m) => m.text.match(/Анкета: <b>(.+?)<\/b>/)?.[1])).toContain("Повтор");
    sent.length = 0;
    await reminders.runReminders(new Date(later.getTime() + 3 * 86_400_000));
    expect(sent.some((m) => m.text.includes("Повтор") && m.text.includes("Итог"))).toBe(false);
    expect(id).toBeTruthy();
  });

  it("counts requests without an outcome for the admin Today queue", async () => {
    const { getStats } = await import("./db");
    const stats = await getStats();
    expect(stats.leadsNoOutcome).toBeGreaterThan(0);
  });
});
