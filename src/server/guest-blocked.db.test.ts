import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { freshDatabase } from "@/test-utils/fresh-db";

// «Гость заблокировал бота» against a real Postgres: a failed send marks the
// guest, reminders about their requests stop and give way to one notice, the
// mark goes when the guest writes again, and the client list can be filtered
// and exported by status.

const BASE = process.env.TEST_DATABASE_URL;

describe.skipIf(!BASE)("guest blocked the bot (real DB)", () => {
  let sql: typeof import("./db").sql;
  let reminders: typeof import("./reminders");
  let crm: typeof import("./crm");
  let inquiry: typeof import("./inquiry");
  const sent: Array<{ chat_id: number; text: string; reply_markup?: unknown }> = [];
  const blockedChats = new Set<number>();
  // 13:00 in Moscow: inside every reminder window.
  const now = new Date("2026-10-20T10:00:00Z");

  beforeAll(async () => {
    process.env.DATABASE_URL = await freshDatabase(BASE!, "guest_blocked");
    process.env.BOT_TOKEN = "123:test";
    process.env.ADMIN_IDS = "999";
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_url: string, init?: { body?: string }) => {
        const body = init?.body ? JSON.parse(init.body) : {};
        if (blockedChats.has(body.chat_id))
          return new Response(
            JSON.stringify({
              ok: false,
              error_code: 403,
              description: "Forbidden: bot was blocked by the user",
            }),
            { status: 403 },
          );
        sent.push(body);
        return new Response(JSON.stringify({ ok: true, result: { message_id: 1 } }), {
          status: 200,
        });
      }),
    );
    ({ sql } = await import("./db"));
    reminders = await import("./reminders");
    crm = await import("./crm");
    inquiry = await import("./inquiry");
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
        status: "new",
        created_at: new Date(now.getTime() - 20 * 60_000),
        ...row,
      })} RETURNING id`;
    return r.id;
  };
  const blockedAt = async (tg: number) =>
    (
      await sql()<
        { at: Date | null }[]
      >`SELECT bot_blocked_at AS at FROM clients WHERE tg_user_id = ${tg}`
    )[0]?.at ?? null;

  it("marks the guest when a server-side send is refused with 403", async () => {
    await crm.trackTelegram({ id: 501, first_name: "Алексей" }, "bot_start");
    blockedChats.add(501);
    expect(await inquiry.notifyClient(501, "привет")).toBe(false);
    expect(await blockedAt(501)).not.toBeNull();
  });

  it("stops the reminder chain and sends one «blocked» notice instead", async () => {
    await crm.trackTelegram({ id: 502, first_name: "Борис" }, "bot_start");
    const blocked = await lead({ profile_name: "Александра", tg_user_id: 501 });
    const ok = await lead({ profile_name: "Вера", tg_user_id: 502 });
    sent.length = 0;
    await reminders.runReminders(now);
    const toAdmins = sent.filter((m) => m.chat_id === 999);
    const nudges = toAdmins.filter((m) => m.text.includes("Заявка ждёт ответа"));
    expect(nudges.map((m) => m.text.match(/Анкета: <b>(.+?)<\/b>/)?.[1])).toEqual(["Вера"]);
    expect(JSON.stringify(nudges[0].reply_markup)).toContain(ok);
    const notices = toAdmins.filter((m) => m.text.includes("Гость заблокировал бота"));
    expect(notices).toHaveLength(1);
    expect(notices[0].text).toContain("Александра");
    const kb = JSON.stringify(notices[0].reply_markup);
    expect(kb).toContain(`lead:blk:${blocked}`);
    expect(kb).not.toContain("lead:reply:");

    sent.length = 0;
    await reminders.runReminders(new Date(now.getTime() + 60 * 60_000));
    expect(sent.filter((m) => m.text.includes(blocked) || m.text.includes("Александра"))).toEqual(
      [],
    );
  });

  it("clears the mark when the guest writes to the bot again", async () => {
    await crm.trackTelegram({ id: 501, first_name: "Алексей" }, "bot_message");
    expect(await blockedAt(501)).toBeNull();
  });

  it("filters and exports the client list by status", async () => {
    await crm.trackTelegram({ id: 503, first_name: "Глеб" }, "bot_start");
    await sql()`UPDATE clients SET bot_blocked_at = now() WHERE tg_user_id = 503`;
    await crm.trackTelegram({ id: 504, first_name: "Денис" }, "bot_start");
    await sql()`UPDATE clients SET status = 'blocked' WHERE tg_user_id = 504`;
    const ids = async (access: "active" | "banned" | "bot_blocked" | "never") =>
      (await crm.listClients({ access })).rows.map((r) => Number(r.tg_user_id)).sort();
    expect(await ids("active")).toEqual([501, 502]);
    expect(await ids("bot_blocked")).toEqual([503]);
    expect(await ids("banned")).toEqual([504]);
    const t = await crm.exportClients({ access: "bot_blocked" });
    const col = t.header.indexOf("Доступ");
    expect(t.rows.map((r) => r[col])).toEqual(["Заблокировал бота"]);
  });
});
