import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { freshDatabase } from "@/test-utils/fresh-db";

// Risk signals on a new request card against a real Postgres: a stop-listed
// client writing from a new account or from the website, one contact across
// several accounts, a burst of requests and a guest who vanished before.

const BASE = process.env.TEST_DATABASE_URL;

describe.skipIf(!BASE)("lead risk signals (real DB)", () => {
  let sql: typeof import("./db").sql;
  let risk: typeof import("./lead-risk");
  const sent: Array<{ chat_id: number; text: string }> = [];
  const now = new Date("2026-10-20T12:00:00Z");

  beforeAll(async () => {
    process.env.DATABASE_URL = await freshDatabase(BASE!, "lead_risk");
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
    risk = await import("./lead-risk");
    await (await import("./crm")).ensureCrmSchema();
    const { addToStoplist } = await import("./client-stoplist");
    await addToStoplist(500, "Не пришёл на встречу", "owner");
  });

  afterAll(async () => {
    vi.unstubAllGlobals();
    await sql().end();
  });

  const lead = (row: Record<string, unknown>) =>
    sql()`INSERT INTO leads ${sql()({ name: "Гость", city: "Москва", created_at: now, ...row })}`;

  it("flags a stop-listed client who writes from a new account with the same phone", async () => {
    await lead({ tg_user_id: 500, method: "phone", contact: "+7 999 111-22-33" });
    const f = await risk.leadRiskFacts({
      tgUserId: 501,
      method: "whatsapp",
      contact: "89991112233",
      now,
    });
    expect(f.stoplisted).toBe("Не пришёл на встречу");
    expect(f.otherAccounts).toBe(1);
  });

  it("finds the stop-listed person by the phone on their client card, even from the website", async () => {
    await sql()`INSERT INTO clients ${sql()({ tg_user_id: 500, phones: ["+79990000777"] })}`;
    const f = await risk.leadRiskFacts({ method: "phone", contact: "8 (999) 000-07-77", now });
    expect(f.stoplisted).toBe("Не пришёл на встречу");
  });

  it("does not repeat the stop list for the listed account itself", async () => {
    const f = await risk.leadRiskFacts({
      tgUserId: 500,
      method: "phone",
      contact: "+79991112233",
      selfStoplisted: true,
      now,
    });
    expect(f.stoplisted).toBeNull();
    expect(f.otherAccounts).toBe(0);
  });

  it("counts a burst of requests and earlier vanishings of one guest", async () => {
    await lead({ tg_user_id: 700, method: "telegram", contact: "@burst_guest" });
    await lead({ tg_user_id: 700, method: "telegram", contact: "@burst_guest" });
    const old = new Date("2026-09-01T12:00:00Z");
    for (let i = 0; i < 2; i++)
      await lead({
        tg_user_id: 700,
        method: "telegram",
        contact: "@burst_guest",
        status: "closed",
        outcome: "lost",
        loss_reason: "silent",
        created_at: old,
      });
    const lines = risk.riskLines(
      await risk.leadRiskFacts({ tgUserId: 700, method: "telegram", contact: "@Burst_Guest", now }),
    );
    expect(lines.join("\n")).toContain("3-я заявка от этого гостя за сутки");
    expect(lines.join("\n")).toContain("пропадал 2 раза");
  });

  it("puts the block on the manager card of a new request", async () => {
    sent.length = 0;
    const { deliverInquiry } = await import("./inquiry");
    const r = await deliverInquiry(
      {
        name: "Новый",
        city: "Москва",
        method: "phone",
        contact: "+7 999 111 22 33",
        locale: "ru",
      } as never,
      { id: 502, first_name: "Новый" } as never,
    );
    expect(r.ok).toBe(true);
    const card = sent.find((m) => m.chat_id === 999 && m.text.includes("Новая заявка"));
    expect(card?.text).toContain("Сигналы риска");
    expect(card?.text).toContain("стоп-листа");
    expect(JSON.stringify((card as { reply_markup?: unknown }).reply_markup)).toContain(
      '"callback_data":"rstop:502:500"',
    );
  });

  it("stays silent for an ordinary new guest", async () => {
    expect(
      await risk.leadRiskBadge({
        tgUserId: 900,
        method: "phone",
        contact: "+971 50 123 4567",
        now,
      }),
    ).toBeNull();
  });

  it("puts the new account on the stop list in one tap, with the listed client's reason", async () => {
    const handlers: Array<[RegExp, (ctx: unknown) => Promise<void>]> = [];
    const bot = {
      command: () => {},
      callbackQuery: (re: RegExp, fn: (ctx: unknown) => Promise<void>) => handlers.push([re, fn]),
    };
    const { registerStoplist } = await import("@/bot/stoplist");
    registerStoplist(bot as never, { isAdmin: (id?: number) => id === 999 });
    const tap = async (from: number, data: string) => {
      const answers: string[] = [];
      const [re, fn] = handlers.find(([r]) => r.test(data))!;
      await fn({
        from: { id: from, first_name: "Менеджер" },
        match: data.match(re),
        answerCallbackQuery: async (o?: { text?: string }) => void answers.push(o?.text ?? ""),
        reply: async () => {},
      });
      return answers[0];
    };
    expect(await tap(12345, "rstop:502:500")).toBe("Нет доступа.");
    expect(await tap(999, "rstop:502:500")).toBe("Добавлен в стоп-лист.");
    const { stoplistEntry } = await import("./client-stoplist");
    expect((await stoplistEntry(502))?.reason).toBe(
      "тот же контакт, что у 500: Не пришёл на встречу",
    );
    expect(await tap(999, "rstop:502:500")).toBe("Этот аккаунт уже в стоп-листе.");
    expect(await tap(999, "rstop:503:777")).toBe("Клиента 777 уже нет в стоп-листе.");
  });
});
