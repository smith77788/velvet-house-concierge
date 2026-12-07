import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { Api } from "grammy";
import { freshDatabase } from "@/test-utils/fresh-db";

// «Именной ключ»: personal links for people of the agency's base, against a
// real Postgres. Who may be written to, the manager's daily queue, the bot
// path, opening a link (also a forwarded one) and the results.

const BASE = process.env.TEST_DATABASE_URL;

describe.skipIf(!BASE)("return from the base (real DB)", () => {
  let sql: typeof import("./db").sql;
  let m: typeof import("./base-return");
  const sent: Array<{ chat_id?: number; text?: string }> = [];

  beforeAll(async () => {
    process.env.DATABASE_URL = await freshDatabase(BASE!, "base_return");
    process.env.BOT_TOKEN = "123:test";
    process.env.ADMIN_IDS = "999";
    process.env.WEBAPP_URL = "https://app.example.com";
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_url: string, init?: { body?: string }) => {
        const body = init?.body ? JSON.parse(init.body) : {};
        sent.push(body);
        if (body.chat_id === 303)
          return new Response(
            JSON.stringify({
              ok: false,
              error_code: 403,
              description: "Forbidden: bot was blocked by the user",
            }),
            { status: 403 },
          );
        return new Response(JSON.stringify({ ok: true, result: {} }), { status: 200 });
      }),
    );
    ({ sql } = await import("./db"));
    m = await import("./base-return");
    await (await import("./crm")).ensureCrmSchema();
    await m.ensureBaseReturnSchema();
    const s = sql();
    // Old bot guests (the bot may write), one of them blocked the bot later
    // in Telegram without us knowing, one active yesterday.
    await s`INSERT INTO clients (tg_user_id, display_name, first_name, bot_started_at, last_seen_at)
      VALUES (301, 'Андрей Петров', 'Андрей', now() - interval '200 days', now() - interval '100 days'),
             (303, 'Борис', 'Борис', now() - interval '200 days', now() - interval '100 days'),
             (304, 'Активный', 'Активный', now() - interval '20 days', now() - interval '1 day')`;
    // Imported base: username, phone only, and nothing to reach them by.
    await s`INSERT INTO clients (display_name, tg_username, phones, source)
      VALUES ('Виктор', 'victor_k', '{}', 'импорт'),
             ('Глеб', NULL, '{"+79991234567"}', 'импорт'),
             ('Без контактов', NULL, '{}', 'импорт')`;
  });

  afterAll(async () => {
    vi.unstubAllGlobals();
    await sql().end();
  });

  it("splits the base: the bot writes only to its old guests, a manager to the rest", async () => {
    expect(await m.eligibleCounts()).toMatchObject({
      bot: 2,
      manual: 2,
      repeatBot: 0,
      repeatManual: 0,
    });
  });

  it("prepares a manager's personal messages with a ready chat link", async () => {
    const q = await m.manualQueue({ key: "1", firstName: "Анна" }, "TrumpBot");
    expect(q.items).toHaveLength(2);
    const victor = q.items.find((i) => i.username === "victor_k")!;
    expect(victor.text).toContain("Здравствуйте, Виктор! Это Анна из Trump Curves.");
    expect(victor.link).toMatch(/^https:\/\/t\.me\/TrumpBot\?start=hi_[A-Za-z0-9_-]{16}$/);
    expect(victor.text).toContain(victor.link);
    expect(victor.text).toContain("ответьте «нет»");
    expect(victor.chatUrl).toBe(`https://t.me/victor_k?text=${encodeURIComponent(victor.text)}`);
    const gleb = q.items.find((i) => i.phone)!;
    expect(gleb.chatUrl).toBe("https://t.me/+79991234567");
    // Asking again gives the same links, not new ones.
    const again = await m.manualQueue({ key: "1", firstName: "Анна" }, "TrumpBot");
    expect(again.items.map((i) => i.link).sort()).toEqual(q.items.map((i) => i.link).sort());
    expect(await m.eligibleCounts()).toMatchObject({ bot: 2, manual: 0 });
  });

  it("«Ответил нет» ends it for good; «Отправил» counts", async () => {
    const q = await m.manualQueue({ key: "1", firstName: "Анна" }, "TrumpBot");
    const victor = q.items.find((i) => i.username === "victor_k")!;
    const gleb = q.items.find((i) => i.phone)!;
    expect(await m.markInvite(victor.id, "sent", "@anna")).toBe(true);
    expect(await m.markInvite(gleb.id, "declined", "@anna")).toBe(true);
    const after = await m.manualQueue({ key: "1", firstName: "Анна" }, "TrumpBot");
    expect(after.items).toHaveLength(0);
    expect(after.doneToday).toBe(1);
    // Even after the repeat window Глеб is never offered again.
    await sql()`UPDATE base_invites SET created_at = now() - interval '200 days'`;
    const later = await m.manualQueue({ key: "2", firstName: "Ольга" }, "TrumpBot");
    expect(later.items.map((i) => i.name)).toEqual(["Виктор"]);
    await sql()`DELETE FROM base_invites WHERE sent_by = '2'`;
    await sql()`UPDATE base_invites SET created_at = now()`;
  });

  it("opening the link greets by name only the right person, once", async () => {
    const [inv] = await sql()<{ token: string }[]>`
      SELECT i.token FROM base_invites i JOIN clients c ON c.id = i.client_id
      WHERE c.tg_username = 'victor_k'`;
    // Forwarded to someone else: no name, the managers are warned.
    sent.length = 0;
    const other = await m.openInvite(inv.token, { id: 777, username: "someone" });
    expect(other).toMatchObject({
      status: "opened",
      recognized: false,
      firstName: "",
      firstOpen: true,
    });
    expect(m.openReply(other, "ru").text).toContain("Добро пожаловать");
    await m.announceReturn(other, { id: 777, username: "someone" });
    expect(sent.some((b) => String(b.text).includes("возможно, переслали"))).toBe(true);
    // The person themselves: Telegram vouches for the @username.
    const own = await m.openInvite(inv.token, { id: 778, username: "Victor_K" });
    expect(own).toMatchObject({ recognized: true, firstName: "Виктор", firstOpen: false });
    expect(m.openReply(own, "ru").text).toContain("С возвращением, Виктор");
    expect((await m.openInvite("nope_nope_nope", { id: 1 })).status).toBe("unknown");
  });

  it("the bot path: sends to old guests, marks blocked chats, stops on «Не писать мне»", async () => {
    sent.length = 0;
    const api = {
      sendMessage: async (chat_id: number, text: string, other?: object) => {
        sent.push({ chat_id, text, ...other });
        if (chat_id === 303) throw new Error("Forbidden: bot was blocked by the user");
        return {};
      },
    } as unknown as Api;
    const res = await m.sendBotInvites(api, "TrumpBot", "@owner", { pauseMs: 0 });
    expect(res).toEqual({ sent: 1, failed: 1, left: 0 });
    const msg = sent.find((b) => b.chat_id === 301) as {
      text: string;
      reply_markup: { inline_keyboard: { text: string; url?: string; callback_data?: string }[][] };
    };
    expect(msg.text).toContain("Здравствуйте, Андрей.");
    const [open] = msg.reply_markup.inline_keyboard[0];
    expect(open.url).toMatch(/\?start=hi_/);
    const stop = msg.reply_markup.inline_keyboard[1][0].callback_data!;
    const [blocked] = await sql()<{ bot_blocked_at: Date | null }[]>`
      SELECT bot_blocked_at FROM clients WHERE tg_user_id = 303`;
    expect(blocked.bot_blocked_at).not.toBeNull();
    // Someone else cannot press it for them.
    const token = stop.replace("hi_stop:", "");
    expect(await m.declineByToken(token, 999)).toBe(false);
    expect(await m.declineByToken(token, 301)).toBe(true);
    // The bot's own guest is recognised by their Telegram ID.
    const opened = await m.openInvite(token, { id: 301 });
    expect(opened.status).toBe("unknown");
  });

  it("counts results from link to request", async () => {
    await sql()`INSERT INTO leads (name, city, method, contact, tg_user_id, status)
      VALUES ('Виктор', 'Москва', 'telegram', '@victor_k', 777, 'new')`;
    const r = await m.returnReport();
    expect(r.manual).toMatchObject({ sent: 1, opened: 1, requests: 1, declined: 1 });
    expect(r.bot).toMatchObject({ sent: 1, declined: 1, blocked: 1, opened: 0 });
  });

  it("repeat: a guest whose rhythm is due comes first, with a discreet text and their last choice", async () => {
    const s = sql();
    const [p] = await s<{ id: string }[]>`
      INSERT INTO profiles (name, city_slug, status) VALUES ('Анна', 'moscow', 'published') RETURNING id`;
    // Регулярный гость: evenings every ~20 days, the last one 25 days ago.
    const [reg] = await s<{ id: string }[]>`
      INSERT INTO clients (display_name, first_name, tg_username, phones, source)
      VALUES ('Дмитрий', 'Дмитрий', 'dima_r', '{}', 'импорт') RETURNING id`;
    // Fresh guest: one evening 5 days ago, not yet due (30 days by default).
    const [fresh] = await s<{ id: string }[]>`
      INSERT INTO clients (display_name, tg_username, phones, source)
      VALUES ('Егор', 'egor_f', '{}', 'импорт') RETURNING id`;
    for (const [client, days] of [
      [reg.id, 65],
      [reg.id, 45],
      [reg.id, 25],
      [fresh.id, 5],
    ] as const) {
      await s`INSERT INTO leads (name, city, method, contact, status, outcome, client_id, profile_id,
          profile_name, created_at)
        VALUES ('x', 'Москва', 'telegram', '@x', 'closed', 'done', ${client}, ${p.id}, 'Анна',
          now() - make_interval(days => ${days}))`;
    }
    const counts = await m.eligibleCounts();
    expect(counts.repeatManual).toBe(1);
    const q = await m.manualQueue({ key: "3", firstName: "Ира" }, "TrumpBot");
    expect(q.items[0]).toMatchObject({ name: "Дмитрий", kind: "repeat" });
    expect(q.items[0].text).toContain("Давно вас не было");
    // The phone's notification shows no model's name.
    expect(q.items[0].text).not.toContain("Анна");
    // Егор is neither due nor offered the "we renewed the service" text.
    expect(q.items.some((i) => i.name === "Егор")).toBe(false);

    const [inv] = await s<{ token: string }[]>`
      SELECT token FROM base_invites WHERE id = ${q.items[0].id}::bigint`;
    const opened = await m.openInvite(inv.token, { id: 901, username: "dima_r" });
    expect(opened).toMatchObject({
      kind: "repeat",
      last: { profileId: p.id, profileName: "Анна" },
    });
    const reply = m.openReply(opened, "ru");
    expect(reply.text).toContain("В прошлый раз: <b>Анна</b>, Москва");
    // One tap to the request form for her, contacts prefilled.
    expect(JSON.stringify(reply.reply_markup)).toContain(`/book/${p.id}`);
    expect(reply.text).toContain("Нажмите «Повторить»");

    // A shared rebook link must fail closed when the remembered profile goes stale.
    await s`UPDATE profiles SET updated_at = now() - interval '31 days' WHERE id = ${p.id}`;
    const stale = await m.openInvite(inv.token, { id: 901, username: "dima_r" });
    expect(stale.status).toBe("opened");
    if (stale.status !== "opened") throw new Error("repeat invite unexpectedly closed");
    expect(stale.last).toMatchObject({ profileId: null, profileName: "Анна" });
    expect(JSON.stringify(m.openReply(stale, "ru").reply_markup)).not.toContain(`/book/${p.id}`);
    await s`UPDATE profiles SET updated_at = now() WHERE id = ${p.id}`;

    // Forwarded: no name, no last choice.
    const other = await m.openInvite(inv.token, { id: 902, username: "stranger" });
    expect(other).toMatchObject({ recognized: false, last: null });
    expect((await m.returnReport()).repeat.manual).toMatchObject({ opened: 1 });
  });

  it("repeat: stops after two unopened reminders until the next evening", async () => {
    const s = sql();
    const [c] = await s<{ id: string }[]>`
      INSERT INTO clients (display_name, tg_username, phones, source)
      VALUES ('Жора', 'zhora_q', '{}', 'импорт') RETURNING id`;
    await s`INSERT INTO leads (name, city, method, contact, status, outcome, client_id, created_at)
      VALUES ('x', 'Москва', 'telegram', '@x', 'closed', 'done', ${c.id}, now() - interval '100 days')`;
    const before = (await m.eligibleCounts()).repeatManual;
    await s`INSERT INTO base_invites (client_id, token, channel, kind, created_at)
      VALUES (${c.id}, 'tok_zhora_1_aaaa', 'manual', 'repeat', now() - interval '60 days'),
             (${c.id}, 'tok_zhora_2_aaaa', 'manual', 'repeat', now() - interval '30 days')`;
    expect((await m.eligibleCounts()).repeatManual).toBe(before - 1);
  });

  it("repeat, automatic: the bot reminds due bot guests itself, gently and once", async () => {
    const s = sql();
    const { ensureReminderSchema } = await import("./reminders");
    await ensureReminderSchema();
    // Due (one evening 40 days ago), just got «Повторить встречу», status messages off.
    const ids: Record<number, string> = {};
    for (const [tg, notify] of [
      [401, true],
      [402, true],
      [403, false],
    ] as const) {
      const [c] = await s<{ id: string }[]>`
        INSERT INTO clients (tg_user_id, display_name, first_name, bot_started_at, last_seen_at, notify_status)
        VALUES (${tg}, ${"Гость " + tg}, ${"Гость"}, now() - interval '90 days', now() - interval '40 days', ${notify})
        RETURNING id`;
      ids[tg] = c.id;
      const [l] = await s<{ id: string }[]>`
        INSERT INTO leads (name, city, method, contact, status, outcome, client_id, tg_user_id, created_at)
        VALUES ('x', 'Москва', 'telegram', '@x', 'closed', 'done', ${c.id}, ${tg}, now() - interval '40 days')
        RETURNING id`;
      if (tg === 402)
        await s`INSERT INTO lead_reminders (lead_id, kind, sent_at)
          VALUES (${l.id}, 'rebook', now() - interval '5 days')`;
    }
    const got: { chat_id: number; text: string }[] = [];
    const api = {
      sendMessage: async (chat_id: number, text: string) => {
        got.push({ chat_id, text });
        return {};
      },
    } as unknown as Api;

    // The owner's switch is respected.
    const { setSetting } = await import("./db");
    await setSetting(m.REPEAT_AUTO_SETTING, "0");
    expect(await m.sendRepeatReminders(api, "TrumpBot", { pauseMs: 0 })).toEqual({
      sent: 0,
      failed: 0,
    });
    await setSetting(m.REPEAT_AUTO_SETTING, "1");

    const r = await m.sendRepeatReminders(api, "TrumpBot", { pauseMs: 0 });
    expect(r).toEqual({ sent: 1, failed: 0 });
    expect(got.map((g) => g.chat_id)).toEqual([401]);
    expect(got[0].text).toContain("Давно не виделись");
    const [inv] = await s<{ sent_by: string; kind: string }[]>`
      SELECT sent_by, kind FROM base_invites WHERE client_id = ${ids[401]}`;
    expect(inv).toEqual({ sent_by: m.AUTO_ACTOR, kind: "repeat" });
    // Next hour: nobody new, and 401 is not written to again.
    expect(await m.sendRepeatReminders(api, "TrumpBot", { pauseMs: 0 })).toEqual({
      sent: 0,
      failed: 0,
    });
    expect(got).toHaveLength(1);
  });
});
