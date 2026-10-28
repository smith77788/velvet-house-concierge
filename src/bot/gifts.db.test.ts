import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { freshDatabase } from "@/test-utils/fresh-db";

// Anonymous gifts and guest passes against a real Postgres, with the Telegram
// API faked. Runs only when TEST_DATABASE_URL points at a scratch server.

const BASE = process.env.TEST_DATABASE_URL;
const DAY = 86_400_000;

type Call = { method: string; payload: Record<string, unknown> };

describe.skipIf(!BASE)("gifts and guest passes (real DB)", () => {
  const ADMIN = 1;
  const GIVER = 6000;
  const FRIEND = 6001;
  const PAYER = 6002;
  const calls: Call[] = [];
  let bot: import("grammy").Bot;
  let sql: typeof import("@/server/db").sql;
  let club: typeof import("@/server/club");
  let gifts: typeof import("@/server/gifts");
  let upd = 1;
  let msgId = 1;

  // Telegram language per test user (none means Russian).
  const LANG: Record<number, string> = { 6500: "en", 6501: "ar-SA" };
  const user = (id: number) => ({
    id,
    is_bot: false,
    first_name: `u${id}`,
    username: `u${id}`,
    ...(LANG[id] ? { language_code: LANG[id] } : {}),
  });
  const chat = (id: number) => ({ id, type: "private" as const, first_name: `u${id}` });
  const sent = (to?: number) =>
    calls.filter(
      (c) => c.method === "sendMessage" && (to === undefined || c.payload.chat_id === to),
    );
  const lastText = (to: number) => String(sent(to).at(-1)?.payload.text ?? "");

  async function text(from: number, t: string) {
    await bot.handleUpdate({
      update_id: upd++,
      message: {
        message_id: msgId++,
        date: 0,
        chat: chat(from),
        from: user(from),
        text: t,
        entities: [{ type: "bot_command", offset: 0, length: t.split(" ")[0].length }],
      },
    } as never);
  }
  async function press(from: number, data: string) {
    await bot.handleUpdate({
      update_id: upd++,
      callback_query: {
        id: String(upd),
        from: user(from),
        chat_instance: "x",
        data,
        message: { message_id: msgId++, date: 0, chat: chat(from), text: "x" },
      },
    } as never);
  }
  async function preCheckout(from: number, payload: string, amount: number) {
    await bot.handleUpdate({
      update_id: upd++,
      pre_checkout_query: {
        id: "q" + upd,
        from: user(from),
        currency: "XTR",
        total_amount: amount,
        invoice_payload: payload,
      },
    } as never);
    return calls.filter((c) => c.method === "answerPreCheckoutQuery").at(-1)!.payload;
  }
  async function service(
    from: number,
    key: string,
    payload: string,
    amount: number,
    charge: string,
  ) {
    await bot.handleUpdate({
      update_id: upd++,
      message: {
        message_id: msgId++,
        date: 0,
        chat: chat(from),
        from: user(from),
        [key]: {
          currency: "XTR",
          total_amount: amount,
          invoice_payload: payload,
          telegram_payment_charge_id: charge,
          provider_payment_charge_id: "",
        },
      },
    } as never);
  }
  const codeIn = (s: string) => /start=g_([a-z2-9]{10})/.exec(s)?.[1] ?? null;
  async function daysLeft(userId: number, scope = "all") {
    const [row] = await sql()<{ expires_at: Date }[]>`
      SELECT expires_at FROM club_access WHERE tg_user_id = ${userId} AND scope = ${scope}`;
    return row ? (new Date(row.expires_at).getTime() - Date.now()) / DAY : null;
  }

  beforeAll(async () => {
    process.env.DATABASE_URL = await freshDatabase(BASE!, "gifts");
    process.env.ADMIN_IDS = String(ADMIN);
    process.env.BOT_TOKEN = "123:fake";
    vi.stubGlobal(
      "fetch",
      vi.fn(
        async () =>
          new Response(JSON.stringify({ ok: true, result: { message_id: 1 } }), { status: 200 }),
      ),
    );
    ({ sql } = await import("@/server/db"));
    club = await import("@/server/club");
    gifts = await import("@/server/gifts");
    const { Bot } = await import("grammy");
    const { registerGifts } = await import("./gifts");
    const { registerClub } = await import("./club");
    bot = new Bot("123:fake", {
      botInfo: {
        id: 99,
        is_bot: true,
        first_name: "Bot",
        username: "test_bot",
        can_join_groups: false,
        can_read_all_group_messages: false,
        supports_inline_queries: false,
        can_connect_to_business: false,
        has_main_web_app: false,
      } as never,
    });
    bot.api.config.use(async (_prev, method, payload) => {
      calls.push({ method, payload: payload as Record<string, unknown> });
      const result = method.startsWith("send")
        ? { message_id: msgId++, date: 0, chat: { id: 0, type: "private" } }
        : true;
      return { ok: true, result } as never;
    });
    const opts = { isAdmin: (id?: number) => id === ADMIN, webAppUrl: "https://app.test" };
    const { registerGuestMenu } = await import("./guest-menu");
    registerGuestMenu(bot, opts);
    registerGifts(bot, opts);
    registerClub(bot, opts);
  });

  afterAll(async () => {
    await sql().end();
    vi.unstubAllGlobals();
  });

  let giftCode = "";

  it("sells a gift for Stars and hands the buyer a one-time link", async () => {
    // Only access forever is sold; an old 30-day button opens the same purchase.
    await press(GIVER, "gift:buy:forever");
    let inv = calls.filter((c) => c.method === "sendInvoice").at(-1)!.payload;
    expect(inv.payload).toBe(`gift:forever:${GIVER}:12000`);
    await press(GIVER, "gift:buy:month");
    inv = calls.filter((c) => c.method === "sendInvoice").at(-1)!.payload;
    expect(inv.payload).toBe(`gift:forever:${GIVER}:12000`);
    // A gift invoice issued before the switch is still taken at its terms.
    expect((await preCheckout(GIVER, `gift:month:${GIVER}:1500`, 1500)).ok).toBe(true);
    // Someone else's invoice, or a wrong amount, is refused.
    expect((await preCheckout(FRIEND, `gift:month:${GIVER}:1500`, 1500)).ok).toBe(false);
    expect((await preCheckout(GIVER, `gift:month:${GIVER}:1`, 1)).ok).toBe(false);

    await service(GIVER, "successful_payment", `gift:month:${GIVER}:1500`, 1500, "g-1");
    giftCode = codeIn(lastText(GIVER))!;
    expect(giftCode).toMatch(/^[a-z2-9]{10}$/);
    // The share button carries a neutral text, not the brand.
    const kb = JSON.stringify(sent(GIVER).at(-1)!.payload.reply_markup);
    expect(kb).toContain("t.me/share/url");
    expect(decodeURIComponent(kb)).not.toContain("Trump");
    // The buyer has no access from it.
    expect(await daysLeft(GIVER)).toBeNull();

    const before = calls.length;
    await service(GIVER, "successful_payment", `gift:month:${GIVER}:1500`, 1500, "g-1");
    expect(calls.length).toBe(before);
  });

  it("opens only after the 18+ confirmation, once, and tells the giver without names", async () => {
    await text(GIVER, `/start g_${giftCode}`);
    expect(lastText(GIVER)).toContain("ваша собственная ссылка");

    await text(FRIEND, `/start g_${giftCode}`);
    expect(lastText(FRIEND)).toContain("18");
    expect(await daysLeft(FRIEND)).toBeNull();

    await press(FRIEND, `gift:open:${giftCode}`);
    expect(await daysLeft(FRIEND)).toBeCloseTo(30, 1);
    const toGiver = lastText(GIVER);
    expect(toGiver).toContain("подарок открыт");
    expect(toGiver).not.toContain(String(FRIEND));
    expect(toGiver).not.toContain(`u${FRIEND}`);

    await press(FRIEND + 1, `gift:open:${giftCode}`);
    expect(lastText(FRIEND + 1)).toContain("уже открыт");
    expect(await daysLeft(FRIEND + 1)).toBeNull();
  });

  it("gives guest passes only to guests with access, for new people, within the quota", async () => {
    const NOBODY = 6100;
    await text(NOBODY, "/pass");
    expect(lastText(NOBODY)).toContain("/premium");

    // PAYER buys access and may invite.
    expect((await preCheckout(PAYER, `club:month:all:${PAYER}:1500`, 1500)).ok).toBe(true);
    await service(PAYER, "successful_payment", `club:month:all:${PAYER}:1500`, 1500, "c-payer");
    expect(await daysLeft(PAYER)).toBeCloseTo(30, 1);
    const codes: string[] = [];
    for (let i = 0; i < 3; i++) {
      await text(PAYER, "/pass");
      codes.push(codeIn(lastText(PAYER))!);
    }
    expect(codes.every(Boolean)).toBe(true);
    await text(PAYER, "/pass");
    expect(lastText(PAYER)).toContain("закончились");

    // A new person gets 48 hours; the "ends soon" reminder is skipped.
    const NEW = 6200;
    await press(NEW, `gift:open:${codes[0]}`);
    expect(await daysLeft(NEW)).toBeCloseTo(2, 1);
    const [row] = await sql()<{ reminder_stage: number }[]>`
      SELECT reminder_stage FROM club_access WHERE tg_user_id = ${NEW} AND scope = 'all'`;
    expect(row.reminder_stage).toBe(1);
    const due = await club.takeDueReminders();
    expect(due.some((r) => r.userId === NEW)).toBe(false);

    // Someone who already had access, or already used a pass, can't take another.
    await press(NEW, `gift:open:${codes[1]}`);
    expect(lastText(NEW)).toContain("только для тех");
    await press(GIVER, `gift:open:${codes[1]}`);
    expect(await daysLeft(GIVER)).toBeCloseTo(2, 1);
    // GIVER now has access too, so a third person can't be GIVER again.
    await press(GIVER, `gift:open:${codes[2]}`);
    expect(lastText(GIVER)).toContain("только для тех");

    const q = await gifts.passQuota(PAYER);
    expect(q.left).toBe(0);
  });

  it("shows the guest's access and offers the gift menu in the bot menu", async () => {
    await text(PAYER, "☰ Меню");
    const menu = sent(PAYER).at(-1)!.payload;
    expect(String(menu.text)).toContain("открыт <b>до ");
    expect(String(menu.text)).toContain("все города");
    // A new guest without access gets the menu straight away, not a path quiz.
    await text(6100, "/menu");
    expect(lastText(6100)).toContain("· меню");
    expect(lastText(6100)).not.toContain("Какой сценарий");
    await press(PAYER, "gm:gift");
    expect(lastText(PAYER)).toContain("Гостевые пропуска");
  });

  it("doesn't let access from a gift or a pass be handed on", async () => {
    // FRIEND opened a gift, NEW and GIVER opened passes: none of them paid.
    for (const id of [FRIEND, 6200, GIVER]) {
      await text(id, "/pass");
      expect(lastText(id)).toContain("нельзя передать дальше");
      const q = await gifts.passQuota(id);
      expect(q).toMatchObject({ scope: null, left: 0, blocked: "not_paid" });
    }
    expect(await gifts.createPass(FRIEND)).toEqual({ ok: false, reason: "not_paid" });
    const before = await sql()<{ n: number }[]>`
      SELECT COUNT(*)::int AS n FROM club_gifts WHERE giver_id = ${FRIEND} AND kind = 'pass'`;
    expect(before[0].n).toBe(0);

    // The gift menu explains instead of offering a pass button.
    await text(FRIEND, "/gift");
    const menu = sent(FRIEND).at(-1)!.payload;
    expect(String(menu.text)).toContain("нельзя передать дальше");
    expect(JSON.stringify(menu.reply_markup)).not.toContain("gift:pass");

    // Gifts are still for everyone: they are paid for.
    expect((await preCheckout(FRIEND, `gift:month:${FRIEND}:1500`, 1500)).ok).toBe(true);

    // A pass link FRIEND got before this rule doesn't open either.
    await sql()`
      INSERT INTO club_gifts (code, kind, giver_id, scope, days, link_expires_at)
      VALUES ('oldchain22', 'pass', ${FRIEND}, 'all', 2, now() + interval '7 days')`;
    const LATE = 6300;
    await text(LATE, "/start g_oldchain22");
    expect(lastText(LATE)).toContain("больше не действует");
    await press(LATE, "gift:open:oldchain22");
    expect(lastText(LATE)).toContain("больше не действует");
    expect(await daysLeft(LATE)).toBeNull();

    // Once FRIEND gets access of their own (here from a manager), passes open.
    await club.grantAccess(FRIEND, "all", 30);
    await press(LATE, "gift:open:oldchain22");
    expect(await daysLeft(LATE)).toBeCloseTo(2, 1);
    const q = await gifts.passQuota(FRIEND);
    expect(q.scope).toBe("all");
    expect(q.blocked).toBeUndefined();
    // The old link LATE opened counts towards FRIEND's month.
    expect(q.left).toBe(2);
  });

  it("returns an unopened pass to the pool once its link expires", async () => {
    await sql()`
      UPDATE club_gifts SET link_expires_at = now() - interval '1 minute'
      WHERE giver_id = ${PAYER} AND kind = 'pass' AND status = 'open'`;
    expect((await gifts.passQuota(PAYER)).left).toBe(1);
  });

  it("cancels an unopened gift on refund and leaves club payments to the club", async () => {
    await service(GIVER, "successful_payment", `gift:year:${GIVER}:12000`, 12000, "g-2");
    const code = codeIn(lastText(GIVER))!;
    await service(GIVER, "refunded_payment", `gift:year:${GIVER}:12000`, 12000, "g-2");
    await press(FRIEND + 5, `gift:open:${code}`);
    expect(lastText(FRIEND + 5)).toContain("отменён");

    // A regular club purchase still reaches the club handlers, then offers passes.
    expect((await preCheckout(FRIEND + 6, `club:month:all:${FRIEND + 6}:1500`, 1500)).ok).toBe(
      true,
    );
    await service(
      FRIEND + 6,
      "successful_payment",
      `club:month:all:${FRIEND + 6}:1500`,
      1500,
      "c-1",
    );
    expect(await daysLeft(FRIEND + 6)).toBeCloseTo(30, 1);
    expect(lastText(FRIEND + 6)).toContain("Гостевых пропусков");

    // Refunded access takes its unopened pass links with it.
    await text(FRIEND + 6, "/pass");
    const pass = codeIn(lastText(FRIEND + 6))!;
    expect(pass).toBeTruthy();
    await service(FRIEND + 6, "refunded_payment", `club:month:all:${FRIEND + 6}:1500`, 1500, "c-1");
    expect(await daysLeft(FRIEND + 6)).toBeLessThanOrEqual(0);
    await press(FRIEND + 7, `gift:open:${pass}`);
    expect(lastText(FRIEND + 7)).toContain("больше не действует");
    expect(await daysLeft(FRIEND + 7)).toBeNull();
  });

  it("refunds an unopened gift by admin command, and never an opened one", async () => {
    await service(GIVER, "successful_payment", `gift:month:${GIVER}:1500`, 1500, "g-3");
    const code = codeIn(lastText(GIVER))!;
    await text(ADMIN, `/giftrefund ${code}`);
    expect(calls.some((c) => c.method === "refundStarPayment")).toBe(true);
    expect((await gifts.getGift(code))!.status).toBe("refunded");

    await text(ADMIN, `/giftrefund ${giftCode}`);
    expect(lastText(ADMIN)).toContain("уже открыт");

    const stats = await gifts.giftStats(30);
    expect(stats.sold).toBe(1);
    expect(stats.giftsRedeemed).toBe(1);
    expect(stats.passesRedeemed).toBe(3);
  });

  it("speaks the buyer's and the friend's own language, and knows a second tap", async () => {
    const EN = 6500;
    const AR = 6501;
    const ARABIC = /[\u0600-\u06FF]/;
    const crm = await import("@/server/crm");
    await crm.upsertTelegramClient({ id: EN, language_code: "en" }, "test");

    await text(EN, "/gift");
    const menu = sent(EN).at(-1)!.payload;
    expect(String(menu.text)).toContain("anonymous gift");
    expect(JSON.stringify(menu.reply_markup)).toContain("all cities");

    await press(EN, "gift:buy:forever");
    const inv = calls.filter((c) => c.method === "sendInvoice").at(-1)!.payload;
    expect(String(inv.title)).toBe("Gift · all cities · forever");
    expect(String(inv.title).length).toBeLessThanOrEqual(32);
    expect(String(inv.description).length).toBeLessThanOrEqual(255);
    // A refused pre-checkout explains itself in the payer's language.
    await preCheckout(EN, `gift:month:${EN}:1500`, 1);
    expect(
      String(
        calls.filter((c) => c.method === "answerPreCheckoutQuery").at(-1)!.payload.error_message,
      ),
    ).toContain("Wrong amount");

    await service(EN, "successful_payment", `gift:month:${EN}:1500`, 1500, "g-en");
    expect(lastText(EN)).toContain("Your gift is ready");
    const code = codeIn(lastText(EN))!;
    expect(decodeURIComponent(JSON.stringify(sent(EN).at(-1)!.payload.reply_markup))).toContain(
      "A gift for you",
    );

    await text(AR, `/start g_${code}`);
    expect(lastText(AR)).toMatch(ARABIC);
    expect(lastText(AR)).toContain("كل المدن");
    await press(AR, `gift:open:${code}`);
    expect(lastText(AR)).toMatch(ARABIC);
    expect(await daysLeft(AR)).toBeCloseTo(30, 1);
    // The 18+ button goes away once the gift is opened.
    expect(calls.some((c) => c.method === "editMessageReplyMarkup")).toBe(true);
    // The giver hears it in the language we know them by, still without names.
    expect(lastText(EN)).toContain("Your gift has been opened");
    expect(lastText(EN)).not.toContain(String(AR));

    // Tapping the same button again: "it's yours already", not "someone opened it".
    await press(AR, `gift:open:${code}`);
    expect(lastText(AR)).toContain("/profile");
    await text(AR, `/start g_${code}`);
    expect(lastText(AR)).toContain("/profile");
    await press(FRIEND + 9, `gift:open:${code}`);
    expect(lastText(FRIEND + 9)).toContain("уже открыт");
  });

  it("tells the buyer when a manager refunds their unopened gift", async () => {
    const EN = 6500;
    await service(EN, "successful_payment", `gift:month:${EN}:1500`, 1500, "g-en-2");
    const code = codeIn(lastText(EN))!;
    await text(ADMIN, `/giftrefund ${code}`);
    expect(lastText(EN)).toContain("cancelled");
    expect(lastText(ADMIN)).toContain("Покупатель уведомлён");
    await text(ADMIN, "/giftrefund");
    expect(lastText(ADMIN)).toContain("Укажите код");
  });
});
