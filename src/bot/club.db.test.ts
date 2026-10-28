import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

// Closed-catalogue payments and manual access against a real Postgres, with
// the Telegram API faked. Runs only when TEST_DATABASE_URL points at a scratch
// server: it creates its own database "<name>_club" there, so other DB tests
// that drop tables cannot interfere. TEST_DATABASE_URL=postgres://… bun run test

const BASE = process.env.TEST_DATABASE_URL;
const DAY = 86_400_000;

type Call = { method: string; payload: Record<string, unknown> };

describe.skipIf(!BASE)("closed catalogue payments (real DB)", () => {
  const ADMIN = 1;
  const ADMIN2 = 2;
  const MANAGER = 3;
  const GUEST = 5000;
  const calls: Call[] = [];
  const adminTexts: string[] = [];
  let bot: import("grammy").Bot;
  let club: typeof import("@/server/club");
  let sql: typeof import("@/server/db").sql;
  let upd = 1;
  let msgId = 1;
  // When set, refundStarPayment fails the way Telegram does for a charge
  // that was already refunded (e.g. through Telegram support).
  let alreadyRefunded = false;

  // Telegram language per test user (none means Russian).
  const LANG: Record<number, string> = { 9201: "en" };
  const user = (id: number) => ({
    id,
    is_bot: false,
    first_name: `u${id}`,
    username: `u${id}`,
    ...(LANG[id] ? { language_code: LANG[id] } : {}),
  });
  const chat = (id: number) => ({ id, type: "private" as const, first_name: `u${id}` });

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
  async function press(from: number, data: string, card = "request") {
    await bot.handleUpdate({
      update_id: upd++,
      callback_query: {
        id: String(upd),
        from: user(from),
        chat_instance: "x",
        data,
        message: { message_id: msgId++, date: 0, chat: chat(from), text: card },
      },
    } as never);
  }
  async function preCheckout(from: number, payload: string, amount: number, currency = "XTR") {
    await bot.handleUpdate({
      update_id: upd++,
      pre_checkout_query: {
        id: "q" + upd,
        from: user(from),
        currency,
        total_amount: amount,
        invoice_payload: payload,
      },
    } as never);
    return calls.filter((c) => c.method === "answerPreCheckoutQuery").at(-1)!.payload;
  }
  async function serviceMessage(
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
  const paid = (from: number, payload: string, amount: number, charge: string) =>
    serviceMessage(from, "successful_payment", payload, amount, charge);
  const refunded = (from: number, payload: string, amount: number, charge: string) =>
    serviceMessage(from, "refunded_payment", payload, amount, charge);

  async function access(userId: number, scope: string): Promise<Date | null> {
    const [row] = await sql()<{ expires_at: Date }[]>`
      SELECT expires_at FROM club_access WHERE tg_user_id = ${userId} AND scope = ${scope}`;
    return row ? new Date(row.expires_at) : null;
  }
  const daysLeft = async (userId: number, scope: string) => {
    const d = await access(userId, scope);
    return d ? (d.getTime() - Date.now()) / DAY : null;
  };

  beforeAll(async () => {
    // A database of its own on the same server.
    const url = new URL(BASE!);
    const name = `${url.pathname.slice(1) || "postgres"}_club`;
    const postgres = (await import("postgres")).default;
    const admin = postgres(BASE!, { max: 1, onnotice: () => {} });
    const [exists] = await admin`SELECT 1 FROM pg_database WHERE datname = ${name}`;
    if (!exists) await admin.unsafe(`CREATE DATABASE "${name}"`);
    await admin.end();
    url.pathname = `/${name}`;

    process.env.DATABASE_URL = url.toString();
    process.env.ADMIN_IDS = `${ADMIN},${ADMIN2}`;
    process.env.BOT_TOKEN = "123:fake";
    // notifyAdmins talks to the Bot API with fetch: record instead of sending.
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_url: string, init?: { body?: string }) => {
        const body = JSON.parse(init?.body ?? "{}") as { text?: string };
        adminTexts.push(String(body.text ?? ""));
        return new Response(JSON.stringify({ ok: true, result: { message_id: 1 } }), {
          status: 200,
        });
      }),
    );

    ({ sql } = await import("@/server/db"));
    await sql()`DROP TABLE IF EXISTS club_access_log, club_payments, club_payment_parts, club_access, settings CASCADE`;
    club = await import("@/server/club");

    const { Bot } = await import("grammy");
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
      if (method === "refundStarPayment" && alreadyRefunded) {
        return {
          ok: false,
          error_code: 400,
          description: "Bad Request: CHARGE_ALREADY_REFUNDED",
        } as never;
      }
      const result = method.startsWith("send")
        ? { message_id: msgId++, date: 0, chat: { id: 0, type: "private" } }
        : true;
      return { ok: true, result } as never;
    });
    registerClub(bot, {
      isAdmin: (id) => id === ADMIN || id === ADMIN2 || id === MANAGER,
      webAppUrl: "https://app.test",
    });
  });

  afterAll(async () => {
    await sql().end();
    vi.unstubAllGlobals();
  });

  it("issues a Stars invoice priced on the server for the chosen city", async () => {
    await press(GUEST, "club:buy:forever:moscow");
    let inv = calls.filter((c) => c.method === "sendInvoice").at(-1)!.payload;
    expect(inv.currency).toBe("XTR");
    expect(inv.payload).toBe(`club:forever:moscow:${GUEST}:7000`);
    expect(inv.prices).toEqual([{ label: expect.any(String), amount: 7000 }]);
    // A 30-day button left in an old chat sells access forever too.
    await press(GUEST, "club:buy:month:moscow");
    inv = calls.filter((c) => c.method === "sendInvoice").at(-1)!.payload;
    expect(inv.payload).toBe(`club:forever:moscow:${GUEST}:7000`);
  });

  it("rejects forged, stale or mismatched checkouts", async () => {
    // All cities at the one-city price.
    expect((await preCheckout(GUEST, `club:month:all:${GUEST}:900`, 900)).ok).toBe(false);
    // Amount differs from the invoice.
    expect((await preCheckout(GUEST, `club:month:moscow:${GUEST}:900`, 1)).ok).toBe(false);
    // Another currency.
    expect((await preCheckout(GUEST, `club:month:moscow:${GUEST}:900`, 900, "USD")).ok).toBe(false);
    // Invoice issued to another account.
    expect((await preCheckout(GUEST + 1, `club:month:moscow:${GUEST}:900`, 900)).ok).toBe(false);
    // Garbage and unknown cities.
    expect((await preCheckout(GUEST, "club:month:atlantis:5000:900", 900)).ok).toBe(false);
    expect((await preCheckout(GUEST, "nonsense", 900)).ok).toBe(false);
    // Price changed after the invoice was issued.
    const { setSetting } = await import("@/server/db");
    await setSetting("club_price_city_month", "950");
    expect((await preCheckout(GUEST, `club:month:moscow:${GUEST}:900`, 900)).ok).toBe(false);
    await setSetting("club_price_city_month", "900");
    expect((await preCheckout(GUEST, `club:month:moscow:${GUEST}:900`, 900)).ok).toBe(true);
  });

  it("opens the city once per charge and extends from the current expiry", async () => {
    const payload = `club:month:moscow:${GUEST}:900`;
    await paid(GUEST, payload, 900, "ch-1");
    expect(await daysLeft(GUEST, "moscow")).toBeCloseTo(30, 1);
    expect(await daysLeft(GUEST, "all")).toBeNull();

    // Telegram re-delivers the same update: nothing changes, no second message.
    const before = calls.length;
    await paid(GUEST, payload, 900, "ch-1");
    expect(await daysLeft(GUEST, "moscow")).toBeCloseTo(30, 1);
    expect(calls.length).toBe(before);

    await paid(GUEST, payload, 900, "ch-2");
    expect(await daysLeft(GUEST, "moscow")).toBeCloseTo(60, 1);
    const grants = await club.getAccess(GUEST);
    expect(club.canView(grants, "moscow")).toBe(true);
    expect(club.canView(grants, "dubai")).toBe(false);
  });

  it("does not lose a period when two first payments land at once", async () => {
    const plan = club.getPlan("month")!;
    const pay = (userId: number, chargeId: string) =>
      club.recordPayment({ userId, plan, scope: "all", stars: 1500, chargeId });
    const users = [7001, 7002];
    // Hold the access table so every payment reaches the expiry read together.
    const postgres = (await import("postgres")).default;
    const other = postgres(process.env.DATABASE_URL!, { max: 1 });
    let running: Promise<import("@/server/club").RecordedPayment[]> = Promise.resolve([]);
    await other.begin(async (t) => {
      await t`LOCK TABLE club_access IN EXCLUSIVE MODE`;
      running = Promise.all(
        users.flatMap((u) => [pay(u, `race-${u}-a`), pay(u, `race-${u}-b`), pay(u, `race-${u}-a`)]),
      );
      await new Promise((r) => setTimeout(r, 300));
    });
    await other.end();
    const res = await running;
    expect(res.filter((r) => r.duplicate)).toHaveLength(users.length);
    for (const u of users) expect(await daysLeft(u, "all")).toBeCloseTo(60, 1);
  });

  it("refunds once: /refund and Telegram's notice do not take days back twice", async () => {
    adminTexts.length = 0;
    await text(ADMIN, "/refund ch-2");
    expect(calls.some((c) => c.method === "refundStarPayment")).toBe(true);
    expect(await daysLeft(GUEST, "moscow")).toBeCloseTo(30, 1);

    await refunded(GUEST, `club:month:moscow:${GUEST}:900`, 900, "ch-2");
    expect(await daysLeft(GUEST, "moscow")).toBeCloseTo(30, 1);
    expect(adminTexts.filter((t) => t.includes("возврат"))).toHaveLength(0);

    // A refund Telegram made without /refund is applied too.
    await refunded(GUEST, `club:month:moscow:${GUEST}:900`, 900, "ch-1");
    expect(await daysLeft(GUEST, "moscow")).toBeLessThanOrEqual(0.01);
    expect(adminTexts.some((t) => t.includes("возврат"))).toBe(true);
    const [p] = await sql()<{ status: string }[]>`
      SELECT status FROM club_payments WHERE charge_id = 'ch-1'`;
    expect(p.status).toBe("refunded");
    expect(await club.getAccess(GUEST)).toEqual([]);
    // Refunded to nothing: no "your access ended, renew" message follows.
    expect((await club.takeDueReminders()).filter((r) => r.userId === GUEST)).toEqual([]);
  });

  it("/refund still takes the days back when Telegram says the charge was already refunded", async () => {
    const guest = 5100;
    await paid(guest, `club:month:moscow:${guest}:900`, 900, "ch-ar");
    expect(await daysLeft(guest, "moscow")).toBeCloseTo(30, 1);
    alreadyRefunded = true;
    try {
      await text(ADMIN, "/refund ch-ar");
    } finally {
      alreadyRefunded = false;
    }
    const [p] = await sql()<{ status: string }[]>`
      SELECT status FROM club_payments WHERE charge_id = 'ch-ar'`;
    expect(p.status).toBe("refunded");
    expect(await daysLeft(guest, "moscow")).toBeLessThanOrEqual(0.01);
    const replies = calls.filter((c) => c.method === "sendMessage" && c.payload.chat_id === ADMIN);
    expect(String(replies.at(-1)?.payload.text)).toContain("Возвращено");
  });

  it("takes a price above the Stars limit in several invoices, opening access with the last", async () => {
    const guest = 5200;
    const { setSetting } = await import("@/server/db");
    const lastInvoice = () => calls.filter((c) => c.method === "sendInvoice").at(-1)!.payload;
    const p = (n: number) => `clubx:forever:all:${guest}:274890:${n}:3`;
    await setSetting("club_price_forever", "274890");
    try {
      await press(guest, "club:buy:forever:all");
      expect(lastInvoice().payload).toBe(p(1));
      expect(lastInvoice().prices).toEqual([{ label: expect.any(String), amount: 91630 }]);
      expect(String(lastInvoice().title).length).toBeLessThanOrEqual(32);

      expect((await preCheckout(guest, p(1), 100_000)).ok).toBe(false);
      expect((await preCheckout(guest + 1, p(1), 91630)).ok).toBe(false);
      expect((await preCheckout(guest, `clubx:forever:all:${guest}:1000:1:3`, 334)).ok).toBe(false);
      expect((await preCheckout(guest, p(1), 91630)).ok).toBe(true);
      await paid(guest, p(1), 91630, "sp-1");
      expect(await daysLeft(guest, "all")).toBeNull();
      // The next invoice comes by itself; the paid part is refused before charging.
      expect(lastInvoice().payload).toBe(p(2));
      expect((await preCheckout(guest, p(1), 91630)).ok).toBe(false);

      // Paid twice anyway (two invoices open at once): flagged for a refund, nothing opened.
      adminTexts.length = 0;
      await paid(guest, p(1), 91630, "sp-1b");
      expect(adminTexts.some((t) => t.includes("/refund sp-1b"))).toBe(true);
      expect(await daysLeft(guest, "all")).toBeNull();

      // The price changes half-way: the guest goes on at the price they started with.
      await setSetting("club_price_forever", "300000");
      expect((await preCheckout(guest, p(2), 91630)).ok).toBe(true);
      await press(guest, "club:buy:forever:all");
      expect(lastInvoice().payload).toBe(p(2));
      expect(await club.openPartSets(guest)).toEqual([
        expect.objectContaining({ total: 274890, parts: 3, paid: [1] }),
      ]);

      await paid(guest, p(2), 91630, "sp-2");
      await paid(guest, p(2), 91630, "sp-2"); // re-delivered: nothing changes
      await paid(guest, p(3), 91630, "sp-3");
      // Access forever: no end date the guest could ever reach.
      expect(await daysLeft(guest, "all")).toBeGreaterThan(36_500);
      const [grant] = await club.getAccess(guest);
      expect(club.isForever(grant.expiresAt)).toBe(true);
      expect((await club.takeDueReminders()).filter((r) => r.userId === guest)).toEqual([]);
      const rows = await sql()<{ stars: number; charge_id: string }[]>`
        SELECT stars, charge_id FROM club_payments WHERE tg_user_id = ${guest}`;
      expect(rows).toEqual([{ stars: 274890, charge_id: "split:sp-3" }]);
      expect(await club.openPartSets(guest)).toEqual([]);

      // /refund with any part's code returns every part and takes the access back.
      const before = calls.filter((c) => c.method === "refundStarPayment").length;
      await text(ADMIN, "/refund sp-2");
      const refunds = calls
        .filter((c) => c.method === "refundStarPayment")
        .slice(before)
        .map((c) => c.payload.telegram_payment_charge_id);
      expect(refunds).toEqual(["sp-1", "sp-2", "sp-3"]);
      expect(await daysLeft(guest, "all")).toBeLessThanOrEqual(0.01);
      // Telegram's notice afterwards takes nothing back a second time.
      adminTexts.length = 0;
      await refunded(guest, p(2), 91630, "sp-2");
      expect(adminTexts).toEqual([]);
    } finally {
      await setSetting("club_price_forever", "");
    }
  });

  it("returns a part of an unfinished set on its own", async () => {
    const guest = 5300;
    const { setSetting } = await import("@/server/db");
    await setSetting("club_price_city_year", "150000");
    try {
      const payload = `clubx:year:dubai:${guest}:150000:1:2`;
      await paid(guest, payload, 75000, "sq-1");
      expect(await club.openPartSets(guest)).toHaveLength(1);
      await text(ADMIN, "/refund sq-1");
      expect(calls.at(-2)?.payload.telegram_payment_charge_id).toBe("sq-1");
      expect(await club.openPartSets(guest)).toEqual([]);
      expect(await daysLeft(guest, "dubai")).toBeNull();
    } finally {
      await setSetting("club_price_city_year", "");
    }
  });

  it("approves an access request once, even when two admins press the button", async () => {
    const guest = 8000;
    await press(ADMIN, `club:grant:${guest}:30:dubai`);
    await press(ADMIN2, `club:grant:${guest}:30:dubai`);
    await press(ADMIN, `club:grant:${guest}:30:dubai`);
    expect(await daysLeft(guest, "dubai")).toBeCloseTo(30, 1);
    const notified = calls.filter((c) => c.method === "sendMessage" && c.payload.chat_id === guest);
    expect(notified).toHaveLength(1);
    const second = calls.filter((c) => c.method === "answerCallbackQuery").at(-1)!.payload;
    expect(String(second.text)).toMatch(/уже выдан.*@u1/);

    // An explicit /grant still adds time, and is logged with who did it.
    await text(ADMIN2, `/grant ${guest} 10 dubai`);
    expect(await daysLeft(guest, "dubai")).toBeCloseTo(40, 1);
    const log = await club.listAccessLog(guest);
    expect(log.map((r) => [r.action, r.source, r.actor])).toEqual([
      ["grant", "command", "@u2"],
      ["grant", "request", "@u1"],
    ]);
  });

  it("approves a manual order once and keeps a multi-city profile open", async () => {
    const { setSetting } = await import("@/server/db");
    await setSetting("club_price_rub_city_month", "12 000 ₽");
    await setSetting("club_payment_rub_details", "СБП: test");
    const guest = 8050;
    await sql()`DELETE FROM club_manual_orders WHERE tg_user_id = ${guest}`;
    const order = await club.createManualOrder({
      userId: guest,
      username: "manual",
      plan: club.getPlan("month")!,
      scope: "abu-dhabi",
      method: "rub",
    });
    expect(order?.created).toBe(true);
    // A second tap returns the same open order, so the managers are not paged again.
    const again = await club.createManualOrder({
      userId: guest,
      username: "manual",
      plan: club.getPlan("month")!,
      scope: "abu-dhabi",
      method: "rub",
    });
    expect(again).toMatchObject({ id: order!.id, created: false });

    const first = await club.approveManualOrder(order!.id, ADMIN);
    const second = await club.approveManualOrder(order!.id, ADMIN2);
    expect(first.kind).toBe("approved");
    expect(second.kind).toBe("already_done");
    expect(await daysLeft(guest, "abu-dhabi")).toBeCloseTo(30, 1);
    expect(club.canView(await club.getAccess(guest), ["dubai", "abu-dhabi"])).toBe(true);
  });

  it("repeats the amount and details when the guest follows the receipt link", async () => {
    const { setSetting } = await import("@/server/db");
    const { manualOrderStartText } = await import("./club");
    await setSetting("club_price_rub_all_month", "20 000 ₽");
    await setSetting("club_payment_rub_details", "СБП: +7 900 000-00-00");
    const guest = 8060;
    const order = await club.createManualOrder({
      userId: guest,
      plan: club.getPlan("month")!,
      scope: "all",
      method: "rub",
    });
    const ru = await manualOrderStartText(order!.id, guest, "ru");
    expect(ru).toContain(order!.id);
    expect(ru).toContain("20 000 ₽");
    expect(ru).toContain("СБП: +7 900 000-00-00");
    const ar = await manualOrderStartText(order!.id, guest, "ar-SA");
    expect(ar).toContain("المبلغ");
    expect(ar).toContain("20 000 ₽");
    // Another user's order id reveals nothing.
    const other = await manualOrderStartText(order!.id, guest + 1, "en");
    expect(other).not.toContain("20 000");
    expect(other).toContain("Manual payment request");
  });

  it("offers crypto and roubles before Stars, and takes a rouble order from the bot", async () => {
    // Rouble price and details for all cities were set by the test above.
    const guest = 8070;
    // The table outlives runs; an order left open by an earlier run would be reused.
    await sql()`DELETE FROM club_manual_orders WHERE tg_user_id = ${guest}`;
    const toGuest = () =>
      calls.filter((c) => c.method === "sendMessage" && c.payload.chat_id === guest).at(-1)!
        .payload as {
        text: string;
        reply_markup: { inline_keyboard: { callback_data?: string }[][] };
      };
    const cbs = () =>
      toGuest()
        .reply_markup.inline_keyboard.flat()
        .map((b) => b.callback_data)
        .filter(Boolean) as string[];

    const { setSetting } = await import("@/server/db");
    await setSetting("club_price_rub_all_forever", "2 500 000 ₽");
    await setSetting("club_price_rub_city_forever", "200 000 ₽");
    await text(guest, "/premium");
    expect(toGuest().text).toContain("2 500 000 ₽, доступ навсегда");
    expect(toGuest().text).toContain("200 000 ₽, доступ навсегда");
    // Both prices are buttons of their own: the coverage first, then how to pay.
    const first = toGuest().reply_markup.inline_keyboard.flat();
    expect(first.slice(0, 2).map((b) => [b.callback_data, (b as { text: string }).text])).toEqual([
      ["club:scope:all", "💎 Все города · навсегда · 2 500 000 ₽"],
      ["club:cities", "🏙 Один город · навсегда · 200 000 ₽"],
    ]);
    // Stars sit one tap further, not on the first screen.
    expect(cbs().some((c) => c.startsWith("club:buy:"))).toBe(false);

    await press(guest, "club:scope:all");
    const edit = calls.filter((c) => c.method === "editMessageText").at(-1)!.payload as {
      reply_markup: { inline_keyboard: { callback_data?: string }[][] };
    };
    const allCbs = edit.reply_markup.inline_keyboard.flat().map((b) => b.callback_data);
    expect(allCbs.indexOf("club:man:rub:all")).toBeGreaterThanOrEqual(0);
    expect(allCbs.indexOf("club:man:rub:all")).toBeLessThan(allCbs.indexOf("club:stars:all"));

    // The rouble screen for all cities still offers one city.
    await press(guest, "club:man:rub:all");
    expect(cbs()).toEqual(["club:mo:rub:forever:all", "club:cities", "club:stars:all"]);

    adminTexts.length = 0;
    await press(guest, "club:mo:rub:forever:all");
    expect(toGuest().text).toContain("2 500 000 ₽");
    expect(toGuest().text).toContain("навсегда");
    expect(toGuest().text).toContain("СБП: +7 900 000-00-00");
    expect(cbs()).toContain("club:buy:forever:all"); // Stars as the fallback under the details
    expect(adminTexts.some((t) => t.includes("Новая заявка на ручную оплату"))).toBe(true);
    const [order] = await sql()<{ method: string; status: string }[]>`
      SELECT method, status FROM club_manual_orders WHERE tg_user_id = ${guest}`;
    expect(order).toEqual({ method: "rub", status: "pending" });

    await press(guest, "club:stars:all");
    expect(cbs()).toEqual(["club:buy:forever:all", "club:cities"]);
  });

  it("lets a manager bill one city from an all-cities request", async () => {
    const guest = 8080;
    const { setSetting } = await import("@/server/db");
    await sql()`DELETE FROM club_manual_orders WHERE tg_user_id = ${guest}`;
    await setSetting("club_price_rub_all_forever", "650 000 ₽");
    await setSetting("club_price_rub_city_forever", "200 000 ₽");
    await setSetting("club_payment_rub_details", "СБП: +7 900 000-00-00");
    const markup = () =>
      (
        calls.filter((c) => c.method === "editMessageReplyMarkup").at(-1)!.payload as {
          reply_markup: { inline_keyboard: { text: string; callback_data?: string }[][] };
        }
      ).reply_markup.inline_keyboard.flat();
    await press(ADMIN, `club:billm:${guest}:rub:all`);
    const city = markup().find((b) => b.callback_data === `club:billc:${guest}:rub`);
    expect(city?.text).toContain("Один город · навсегда · 200 000 ₽");
    await press(ADMIN, `club:billc:${guest}:rub`);
    expect(markup().map((b) => b.callback_data)).toContain(
      `club:billp:${guest}:rub:forever:moscow`,
    );
    await press(ADMIN, `club:billp:${guest}:rub:forever:moscow`);
    const [order] = await sql()<{ scope: string; plan: string; amount: string }[]>`
      SELECT scope, plan, amount FROM club_manual_orders WHERE tg_user_id = ${guest}`;
    expect(order).toEqual({ scope: "moscow", plan: "forever", amount: "200 000 ₽" });
  });

  it("lets a manager open access forever, shown as 'навсегда' everywhere", async () => {
    const guest = 8900;
    const said = (id: number) =>
      calls
        .filter((c) => c.method === "sendMessage" && c.payload.chat_id === id)
        .map((c) => String(c.payload.text));
    await press(ADMIN, `club:grant:${guest}:${club.FOREVER_DAYS}:all`);
    const [grant] = await club.getAccess(guest);
    expect(club.isForever(grant.expiresAt)).toBe(true);
    expect(said(guest).at(-1)).toContain("<b>навсегда</b>");
    await text(ADMIN, `/grant ${guest + 1} навсегда moscow`);
    expect(said(ADMIN).at(-1)).toContain("навсегда");
    await text(ADMIN, "/members");
    expect(said(ADMIN).at(-1)).toMatch(new RegExp(`${guest}</code> · все города · навсегда`));
    await text(guest, "/premium");
    expect(said(guest).at(-1)).toContain("Ваш доступ: все города навсегда");
    expect((await club.takeDueReminders()).filter((r) => r.userId === guest)).toEqual([]);
  });

  it("does not sell a scope the guest already has forever", async () => {
    const guest = 8950;
    const said = () =>
      calls
        .filter((c) => c.method === "sendMessage" && c.payload.chat_id === guest)
        .map((c) => c.payload);
    const alerts = () =>
      calls
        .filter((c) => c.method === "answerCallbackQuery")
        .map((c) => String(c.payload.text ?? ""));
    await club.grantAccess(guest, "moscow", club.FOREVER_DAYS);
    await text(guest, "/premium");
    // One city owned: all cities are still on sale.
    expect(JSON.stringify(said().at(-1)?.reply_markup)).toContain("club:scope:all");
    await press(guest, "club:stars:moscow");
    expect(alerts().at(-1)).toContain("навсегда, повторно платить не нужно");
    await press(guest, "club:buy:forever:moscow");
    expect(alerts().at(-1)).toContain("навсегда, повторно платить не нужно");
    expect(calls.filter((c) => c.method === "sendInvoice" && c.payload.chat_id === guest)).toEqual(
      [],
    );
    await club.grantAccess(guest, "all", club.FOREVER_DAYS);
    await text(guest, "/premium");
    const offer = said().at(-1)!;
    expect(String(offer.text)).toContain("доступ ко всем городам навсегда");
    expect(JSON.stringify(offer.reply_markup)).not.toContain("club:scope:all");
    await press(guest, "club:man:rub:sochi");
    expect(alerts().at(-1)).toContain("навсегда, повторно платить не нужно");
  });

  it("revokes with an audit entry and sends no reminders to revoked users", async () => {
    const guest = 9000;
    await club.grantAccess(guest, "all", 2, null, user(ADMIN));
    await text(ADMIN, `/revoke ${guest}`);
    expect(await club.getAccess(guest)).toEqual([]);
    const [last] = await club.listAccessLog(guest);
    expect([last.action, last.actor]).toEqual(["revoke", "@u1"]);
    expect((await club.takeDueReminders()).filter((r) => r.userId === guest)).toEqual([]);

    // Non-admins cannot grant, revoke or refund.
    await text(GUEST, `/grant ${GUEST} 365 all`);
    await press(GUEST, `club:grant:${GUEST}:365:all`);
    expect(await club.getAccess(GUEST)).toEqual([]);
    // Nor can a manager without "placement", from a command or an old card.
    const { setStaffIds } = await import("@/server/telegram-auth");
    setStaffIds([MANAGER], new Map([[MANAGER, ["leads"]]]));
    try {
      await text(MANAGER, `/grant ${MANAGER} 3660 all`);
      await press(MANAGER, `club:grant:${MANAGER}:365:all`);
      await text(MANAGER, `/promo new FREE90 90`);
      expect(await club.getAccess(MANAGER)).toEqual([]);
      const [{ t }] = await sql()`SELECT to_regclass('club_promo_codes')::text AS t`;
      if (t) {
        // Only codes made after this test's commands count (the table outlives runs).
        const rows = await sql()`
          SELECT 1 FROM club_promo_codes
          WHERE upper(code) = 'FREE90' AND created_at > now() - interval '1 minute'`;
        expect(rows).toHaveLength(0);
      }
    } finally {
      setStaffIds([]);
    }
  });

  it("reminds once before the end, and once after it", async () => {
    const guest = 9100;
    await club.grantAccess(guest, "sochi", 2);
    const first = (await club.takeDueReminders()).filter((r) => r.userId === guest);
    expect(first.map((r) => r.kind)).toEqual(["soon"]);
    expect((await club.takeDueReminders()).filter((r) => r.userId === guest)).toEqual([]);
    await sql()`UPDATE club_access SET expires_at = now() - interval '1 hour'
      WHERE tg_user_id = ${guest}`;
    const ended = (await club.takeDueReminders()).filter((r) => r.userId === guest);
    expect(ended.map((r) => r.kind)).toEqual(["ended"]);
    expect((await club.takeDueReminders()).filter((r) => r.userId === guest)).toEqual([]);
  });

  it("tells the guest about a manager's decision in their language, refusing once", async () => {
    const EN = 9202;
    const crm = await import("@/server/crm");
    await crm.upsertTelegramClient({ id: EN, language_code: "en" }, "test");
    const toGuest = () =>
      calls.filter((c) => c.method === "sendMessage" && c.payload.chat_id === EN);

    await press(ADMIN, `club:deny:${EN}`);
    expect(String(toGuest().at(-1)!.payload.text)).toContain("/premium");
    expect(String(toGuest().at(-1)!.payload.text)).not.toMatch(/[А-Яа-я]/);
    // The edited card already says «Отказано»: a second tap sends nothing.
    await press(ADMIN2, `club:deny:${EN}`, "request\n\n✖ Отказано · @u1");
    expect(toGuest()).toHaveLength(1);

    await press(ADMIN, `club:grant:${EN}:30:dubai`);
    const opened = toGuest().at(-1)!.payload;
    expect(String(opened.text)).toContain("is open");
    expect(String(opened.text)).toContain("Dubai");
    expect(JSON.stringify(opened.reply_markup ?? {})).not.toMatch(/[А-Яа-я]/);
  });

  it("reminds and refuses payments in the guest's own language", async () => {
    const EN = 9201;
    const crm = await import("@/server/crm");
    await crm.upsertTelegramClient({ id: EN, language_code: "en" }, "test");
    await club.grantAccess(EN, "sochi", 2);
    const [soon] = (await club.takeDueReminders()).filter((r) => r.userId === EN);
    const { sendReminder } = await import("./club");
    await sendReminder(bot.api, soon, "https://app.test");
    const msg = calls.filter((c) => c.method === "sendMessage" && c.payload.chat_id === EN).at(-1)!;
    expect(String(msg.payload.text)).toContain("ends on");
    expect(String(msg.payload.text)).toContain("Sochi");
    expect(JSON.stringify(msg.payload.reply_markup)).not.toMatch(/[А-Яа-я]/);

    const refused = await preCheckout(EN, `club:month:moscow:${EN}:900`, 1);
    expect(refused.ok).toBe(false);
    expect(refused.error_message).toBe("Wrong amount.");

    await text(EN, "/promo NOSUCHCODE");
    const promo = calls
      .filter((c) => c.method === "sendMessage" && c.payload.chat_id === EN)
      .at(-1)!;
    expect(String(promo.payload.text)).toContain("no such promo code");
  });

  it("paying a request's quote in Stars: checkout and payment answered in the guest's language", async () => {
    const EN = 9201;
    const { encodeQuoteStarsPayload } = await import("@/server/quote-lock-stars");
    const quoteId = "11111111-1111-4111-8111-111111111111";
    const expired = encodeQuoteStarsPayload(
      { quoteId, userId: EN, stars: 150, expiresAt: Math.floor(Date.now() / 1000) - 60 },
      "123:fake",
    );
    const refused = await preCheckout(EN, expired, 150);
    expect(refused.ok).toBe(false);
    expect(refused.error_message).toBe(
      "This invoice has expired. Please ask the manager to send a new one.",
    );

    // Telegram took the Stars but the quote can't be bound (here: it doesn't
    // exist): the guest hears the money is safe, the managers get the charge.
    const live = encodeQuoteStarsPayload(
      { quoteId, userId: EN, stars: 150, expiresAt: Math.floor(Date.now() / 1000) + 3600 },
      "123:fake",
    );
    adminTexts.length = 0;
    await paid(EN, live, 150, "ql-charge-1");
    const toGuest = calls.filter((c) => c.method === "sendMessage" && c.payload.chat_id === EN);
    expect(String(toGuest.at(-1)!.payload.text)).toMatch(/no need to pay again/);
    expect(adminTexts.join("\n")).toMatch(/ql-charge-1/);
  });
});
