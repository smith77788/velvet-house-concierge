import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import os from "node:os";
import path from "node:path";
import { promises as fs } from "node:fs";
import { freshDatabase } from "@/test-utils/fresh-db";

// End-to-end run of the self-placement flow against a real Postgres, with the
// Telegram API faked. Runs only when TEST_DATABASE_URL points at a scratch DB
// (it creates tables there): TEST_DATABASE_URL=postgres://… bun run test

const DB = process.env.TEST_DATABASE_URL;

type Call = { method: string; payload: Record<string, unknown> };

describe.skipIf(!DB)("paid self-placement (real DB)", () => {
  const ADMIN = 1;
  const AGENCY = 2000;
  const MODEL = 3000;
  const GUEST = 4000;
  const SECOND_GUEST = 4001;
  const calls: Call[] = [];
  let bot: import("grammy").Bot;
  let upd = 1;
  let msgId = 1;

  const sent = (chat: number) =>
    calls
      .filter((c) => c.payload.chat_id === chat)
      .map((c) => String(c.payload.text ?? c.payload.caption ?? c.payload.title ?? ""));
  const lastText = (chat: number) => sent(chat).at(-1) ?? "";
  const buttons = (chat: number): string[] => {
    for (let i = calls.length - 1; i >= 0; i--) {
      const c = calls[i];
      const kb = (c.payload.reply_markup as { inline_keyboard?: { callback_data?: string }[][] })
        ?.inline_keyboard;
      if (c.payload.chat_id === chat && kb)
        return kb
          .flat()
          .map((b) => b.callback_data ?? "")
          .filter(Boolean);
    }
    return [];
  };

  // Partners whose Telegram is in another language.
  const LANG: Record<number, string> = { 5000: "en", 5001: "ar" };
  const user = (id: number) => ({
    id,
    is_bot: false,
    first_name: `u${id}`,
    username: `u${id}`,
    language_code: LANG[id],
  });
  const chat = (id: number) => ({ id, type: "private" as const, first_name: `u${id}` });

  async function text(from: number, t: string) {
    const entities = t.startsWith("/")
      ? [{ type: "bot_command" as const, offset: 0, length: t.split(" ")[0].length }]
      : undefined;
    await bot.handleUpdate({
      update_id: upd++,
      message: {
        message_id: msgId++,
        date: 0,
        chat: chat(from),
        from: user(from),
        text: t,
        entities,
      },
    } as never);
  }
  async function photo(from: number, fileId: string) {
    await bot.handleUpdate({
      update_id: upd++,
      message: {
        message_id: msgId++,
        date: 0,
        chat: chat(from),
        from: user(from),
        photo: [{ file_id: fileId, file_unique_id: fileId, width: 10, height: 10 }],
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
        message: { message_id: msgId++, date: 0, chat: chat(from), text: "card" },
      },
    } as never);
  }
  async function pay(from: number, payload: string, amount: number, charge: string) {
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
    const answer = calls.filter((c) => c.method === "answerPreCheckoutQuery").at(-1)!;
    if (!answer.payload.ok) return answer;
    await bot.handleUpdate({
      update_id: upd++,
      message: {
        message_id: msgId++,
        date: 0,
        chat: chat(from),
        from: user(from),
        successful_payment: {
          currency: "XTR",
          total_amount: amount,
          invoice_payload: payload,
          telegram_payment_charge_id: charge,
          provider_payment_charge_id: "",
        },
      },
    } as never);
    return answer;
  }
  const lastInvoicePayload = () =>
    String(calls.filter((c) => c.method === "sendInvoice").at(-1)!.payload.payload);

  beforeAll(async () => {
    process.env.DATABASE_URL = await freshDatabase(DB!, "listings");
    process.env.ADMIN_IDS = String(ADMIN);
    process.env.BOT_TOKEN = "123:fake";
    process.env.UPLOAD_DIR = await fs.mkdtemp(path.join(os.tmpdir(), "lst-"));
    const sharp = (await import("sharp")).default;
    const png = await sharp({
      create: { width: 8, height: 8, channels: 3, background: "#888" },
    })
      .png()
      .toBuffer();
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string, init?: { body?: string }) => {
        // Messages sent straight through the Bot API (src/server/listing-actions.ts).
        const m = /\/bot[^/]+\/(\w+)$/.exec(String(url));
        if (m && init?.body) {
          calls.push({ method: m[1], payload: JSON.parse(init.body) });
          return new Response(JSON.stringify({ ok: true, result: true }), { status: 200 });
        }
        return new Response(new Uint8Array(png), { status: 200 });
      }),
    );

    const { sql } = await import("@/server/db");
    await sql()`DROP TABLE IF EXISTS profile_reports, listing_payments, partners, photos, leads, profiles, settings CASCADE`;

    const { Bot } = await import("grammy");
    const { registerListings } = await import("./listings");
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
      const result =
        method === "getFile"
          ? { file_id: "f", file_unique_id: "f", file_path: "photos/x.jpg" }
          : method.startsWith("send")
            ? { message_id: msgId++, date: 0, chat: { id: 0, type: "private" } }
            : true;
      return { ok: true, result } as never;
    });
    registerListings(bot, { isAdmin: (id) => id === ADMIN, webAppUrl: "https://app.test" });
  });

  afterAll(async () => {
    const { sql } = await import("@/server/db");
    await sql().end();
    vi.unstubAllGlobals();
  });

  let profileId = "";

  it("agency fills the form and gets a consent link for the model", async () => {
    await text(AGENCY, "/start join");
    expect(buttons(AGENCY)).toContain("ls:kind:agency");
    await press(AGENCY, "ls:kind:agency");
    expect(lastText(AGENCY)).toMatch(/Правила размещения/);
    await press(AGENCY, "ls:terms");
    await text(AGENCY, "Агентство Луна");
    await text(AGENCY, "алина");
    await text(AGENCY, "17");
    expect(lastText(AGENCY)).toMatch(/младше 18/);

    await text(AGENCY, "/join");
    await press(AGENCY, "ls:kind:agency");
    await press(AGENCY, "ls:terms");
    await text(AGENCY, "Агентство Луна");
    await text(AGENCY, "алина");
    await text(AGENCY, "24");
    await press(AGENCY, "ls:city:moscow");
    await text(AGENCY, "172");
    await text(AGENCY, "русский, английский");
    await text(AGENCY, "Час 15000 руб, пишите в whatsapp");
    expect(lastText(AGENCY)).toMatch(/Перепишите/);
    await text(AGENCY, "Люблю театр, джаз и долгие прогулки по набережным вечером.");
    await photo(AGENCY, "p1");
    await photo(AGENCY, "p2");
    await new Promise((r) => setTimeout(r, 1400));
    expect(lastText(AGENCY)).toMatch(/Фото: 2/);
    await press(AGENCY, "ls:photos");
    expect(lastText(AGENCY)).toMatch(/Контакты для связи/);
    await text(AGENCY, "@ab, 12345");
    expect(lastText(AGENCY)).toMatch(/Проверьте контакты/);
    await text(AGENCY, "@luna_agency, 8 999 123-45-67");
    expect(buttons(AGENCY)).toContain("ls:vis:club");
    await press(AGENCY, "ls:vis:club");
    expect(lastText(AGENCY)).toMatch(/Алина/);
    expect(lastText(AGENCY)).toMatch(/@luna_agency/);
    await press(AGENCY, "ls:submit");
    const link = /start=c_([A-Za-z0-9_-]{16})/.exec(lastText(AGENCY));
    expect(link).not.toBeNull();

    const { sql } = await import("@/server/db");
    const [row] = await sql()<{ id: string; status: string; moderation: string }[]>`
      SELECT id, status, moderation FROM profiles`;
    expect(row).toMatchObject({ status: "draft", moderation: "awaiting_consent" });
    profileId = row.id;

    // The agency cannot confirm for the model.
    await text(AGENCY, `/start c_${link![1]}`);
    expect(lastText(AGENCY)).toMatch(/сама модель/);

    // The model confirms from her own account and sends the document.
    await text(MODEL, `/start c_${link![1]}`);
    expect(buttons(MODEL)).toContain(`ls:agree:${profileId}`);
    await press(MODEL, `ls:agree:${profileId}`);
    expect(lastText(MODEL)).toMatch(/18\+/);
    await photo(MODEL, "passport");
    expect(lastText(MODEL)).toMatch(/модерацию/);
    // Admin got the document and the decision buttons.
    expect(calls.some((c) => c.method === "sendPhoto" && c.payload.chat_id === ADMIN)).toBe(true);
    expect(buttons(ADMIN)).toContain(`ls:ok:${profileId}`);
  });

  it("nobody but an admin can approve; approval clears the document", async () => {
    const { getListing } = await import("@/server/listings");
    await press(GUEST, `ls:ok:${profileId}`);
    expect((await getListing(profileId))?.moderation).toBe("pending");
    await press(ADMIN, `ls:ok:${profileId}`);
    const l = await getListing(profileId);
    expect(l).toMatchObject({ moderation: "approved", status: "draft", age_doc_file_id: null });
    expect(buttons(AGENCY)).toContain(`ls:buy:place30:${profileId}`);
  });

  it("top is refused before placement; placement publishes; top extends", async () => {
    await press(AGENCY, `ls:buy:top7:${profileId}`);
    expect(calls.filter((c) => c.method === "sendInvoice")).toHaveLength(0);

    await press(AGENCY, `ls:buy:place30:${profileId}`);
    const placePayload = lastInvoicePayload();
    // Someone else cannot pay this invoice.
    const foreign = await pay(GUEST, placePayload, 1000, "x0");
    expect(foreign.payload.ok).toBe(false);
    const ok = await pay(AGENCY, placePayload, 1000, "ch1");
    expect(ok.payload.ok).toBe(true);
    // A re-delivered payment changes nothing.
    await pay(AGENCY, placePayload, 1000, "ch1");

    const { getListing } = await import("@/server/listings");
    let l = await getListing(profileId);
    expect(l?.status).toBe("published");
    const days = (new Date(l!.listed_until!).getTime() - Date.now()) / 86_400_000;
    expect(Math.round(days)).toBe(30);

    await press(AGENCY, `ls:buy:top7:${profileId}`);
    await pay(AGENCY, lastInvoicePayload(), 500, "ch2");
    l = await getListing(profileId);
    expect(Math.round((new Date(l!.top_until!).getTime() - Date.now()) / 86_400_000)).toBe(7);

    const { sql } = await import("@/server/db");
    const [{ n }] = await sql()<{ n: number }[]>`SELECT COUNT(*)::int AS n FROM listing_payments`;
    expect(n).toBe(2);

    // The owner's «Отчёты» tab sees the money and the live profile.
    const { placementReport } = await import("@/server/listings");
    const r = await placementReport(7);
    expect(r).toMatchObject({ available: true, stars: 1500, placePayments: 1, topPayments: 1 });
    expect(r.live).toBe(1);
    expect(r.inTop).toBe(1);
    expect(r.awaitingPayment).toBe(0);
  });

  it("a price change invalidates an old invoice", async () => {
    const { setSetting } = await import("@/server/db");
    await press(AGENCY, `ls:buy:top7:${profileId}`);
    const old = lastInvoicePayload();
    await setSetting("listing_price_top7", "800");
    const r = await pay(AGENCY, old, 500, "ch3");
    expect(r.payload.ok).toBe(false);
  });

  it("one urgent report cannot take down a profile, but an independent quorum can", async () => {
    await text(GUEST, `/start r_${profileId}`);
    await press(GUEST, `ls:rep:consent:${profileId}`);
    const { getListing } = await import("@/server/listings");
    expect((await getListing(profileId))?.status).toBe("published");
    expect(lastText(ADMIN)).toMatch(/Жалоба/);

    // Replaying the same callback is idempotent and cannot increase the
    // independent-reporter count.
    await press(GUEST, `ls:rep:consent:${profileId}`);
    expect((await getListing(profileId))?.status).toBe("published");

    await text(SECOND_GUEST, `/start r_${profileId}`);
    await press(SECOND_GUEST, `ls:rep:consent:${profileId}`);
    expect((await getListing(profileId))?.status).toBe("draft");

    await press(AGENCY, `ls:buy:place30:${profileId}`);
    const r = await pay(AGENCY, lastInvoicePayload(), 1000, "ch4");
    expect(r.payload.ok).toBe(false);

    await press(ADMIN, `ls:rback:${profileId}`);
    expect((await getListing(profileId))?.status).toBe("published");
  });

  it("does not apply a top receipt after a moderation gate changes", async () => {
    const { getProduct, getListing, patchListing, recordListingPayment, findListingPayment } =
      await import("@/server/listings");
    const product = getProduct("top7")!;
    const before = await getListing(profileId);
    await patchListing(profileId, { status: "draft", moderation_note: "reported" });

    const result = await recordListingPayment({
      payload: { product, profileId, userId: AGENCY, stars: 500 },
      username: "u2000",
      stars: 500,
      chargeId: "blocked-top",
    });
    expect(result.topUntil).toBeNull();
    expect((await findListingPayment("blocked-top"))?.days).toBe(0);
    expect((await getListing(profileId))?.top_until?.toISOString()).toBe(
      before?.top_until?.toISOString(),
    );

    await patchListing(profileId, { status: "published", moderation_note: null });
  });

  it("an ended placement hides the profile", async () => {
    const { sql } = await import("@/server/db");
    const { expireListings, getListing } = await import("@/server/listings");
    await sql()`UPDATE profiles SET listed_until = now() - interval '1 hour' WHERE id = ${profileId}`;
    const expired = await expireListings();
    expect(expired.map((l) => l.id)).toEqual([profileId]);
    expect((await getListing(profileId))?.status).toBe("draft");
    await sql()`UPDATE profiles SET listed_until = now() + interval '1 day', status = 'published' WHERE id = ${profileId}`;
  });

  it("the agency edits text only: back to moderation, hidden, live again on approval", async () => {
    const { getListing } = await import("@/server/listings");
    await text(AGENCY, "/my");
    expect(buttons(AGENCY)).toContain(`ls:edit:${profileId}`);
    await press(AGENCY, `ls:edit:${profileId}`);
    await press(AGENCY, "ls:keep"); // name
    await press(AGENCY, "ls:keep"); // age
    await press(AGENCY, "ls:keep"); // city
    await press(AGENCY, "ls:keep"); // height
    await press(AGENCY, "ls:keep"); // languages
    await text(AGENCY, "Обожаю оперу, живопись и неспешные ужины с хорошим разговором.");
    await press(AGENCY, "ls:keep"); // photos
    await press(AGENCY, "ls:keep"); // contacts
    await press(AGENCY, "ls:keep"); // who sees them
    expect(lastText(AGENCY)).toMatch(/повторную модерацию/);
    await press(AGENCY, "ls:submit");
    let l = await getListing(profileId);
    expect(l).toMatchObject({ moderation: "pending", status: "draft" });
    // No new photos: no new document needed.
    expect(lastText(ADMIN)).toMatch(/уже подтверждён/);
    await press(ADMIN, `ls:ok:${profileId}`);
    l = await getListing(profileId);
    expect(l).toMatchObject({ moderation: "approved", status: "published" });
    const { getProfileById } = await import("@/server/db");
    expect((await getProfileById(profileId))?.bio).toMatch(/оперу/);
  });

  it("new photos from the agency ask the model for the document again", async () => {
    const { getListing } = await import("@/server/listings");
    await press(AGENCY, `ls:edit:${profileId}`);
    for (let i = 0; i < 6; i++) await press(AGENCY, "ls:keep");
    await photo(AGENCY, "p3");
    await press(AGENCY, "ls:photos");
    await press(AGENCY, "ls:keep"); // contacts
    await press(AGENCY, "ls:keep"); // who sees them
    await press(AGENCY, "ls:submit");
    expect((await getListing(profileId))?.moderation).toBe("awaiting_age");
    expect(buttons(MODEL)).toContain(`ls:doc:${profileId}`);
    await press(MODEL, `ls:doc:${profileId}`);
    await photo(MODEL, "passport2");
    expect((await getListing(profileId))?.moderation).toBe("pending");
    await press(ADMIN, `ls:ok:${profileId}`);
    expect((await getListing(profileId))?.status).toBe("published");
  });

  it("without Stars, a manager takes payment and turns the top on by hand", async () => {
    const { getListing } = await import("@/server/listings");
    await press(AGENCY, `ls:mgr:top:${profileId}`);
    expect(buttons(ADMIN)).toContain(`ls:grant:top:7:${profileId}`);
    await press(GUEST, `ls:grant:top:7:${profileId}`);
    const before = (await getListing(profileId))?.top_until;
    await press(ADMIN, `ls:grant:top:7:${profileId}`);
    const after = (await getListing(profileId))?.top_until;
    expect(new Date(after!).getTime() - new Date(before!).getTime()).toBeGreaterThan(
      6 * 86_400_000,
    );
  });

  it("closed-catalogue placement moves the profile there and renews only there", async () => {
    const { getProduct, getListing, patchListing, recordListingPayment } =
      await import("@/server/listings");
    const { buyKeyboard } = await import("@/server/listing-actions");
    const open = (await buyKeyboard(profileId, "place")).inline_keyboard.flat();
    expect(open.map((b) => b.callback_data)).toContain(`ls:buy:vip30:${profileId}`);
    expect(open.map((b) => b.callback_data)).toContain(`ls:buy:place30:${profileId}`);

    const res = await recordListingPayment({
      payload: { product: getProduct("vip30")!, profileId, userId: AGENCY, stars: 2500 },
      username: "u2000",
      stars: 2500,
      chargeId: "vip-1",
    });
    expect(res.listedUntil).not.toBeNull();
    expect((await getListing(profileId))?.private).toBe(true);

    // An open placement bought later never pulls it back into the public catalogue.
    await recordListingPayment({
      payload: { product: getProduct("place30")!, profileId, userId: AGENCY, stars: 1000 },
      username: "u2000",
      stars: 1000,
      chargeId: "vip-2",
    });
    expect((await getListing(profileId))?.private).toBe(true);
    const renew = (await buyKeyboard(profileId, "place")).inline_keyboard.flat();
    expect(renew.map((b) => b.callback_data)).not.toContain(`ls:buy:place30:${profileId}`);
    expect(renew.map((b) => b.callback_data)).toContain(`ls:mgr:vip:${profileId}`);

    // Manager path: a closed placement agreed by hand.
    await patchListing(profileId, { private: false });
    await press(AGENCY, `ls:mgr:place:${profileId}`);
    expect(buttons(ADMIN)).toContain(`ls:grant:vip:30:${profileId}`);
    await press(ADMIN, `ls:grant:vip:30:${profileId}`);
    expect((await getListing(profileId))?.private).toBe(true);
    await patchListing(profileId, { private: false });
  });

  it("owners are reminded once before placement and top end", async () => {
    const { sql } = await import("@/server/db");
    const { listingsToRemind } = await import("@/server/listings");
    await sql()`UPDATE profiles SET listed_until = now() + interval '2 days', top_until = now() + interval '5 hours' WHERE id = ${profileId}`;
    const first = await listingsToRemind();
    expect(first.place.map((l) => l.id)).toEqual([profileId]);
    expect(first.top.map((l) => l.id)).toEqual([profileId]);
    const again = await listingsToRemind();
    expect(again.place).toHaveLength(0);
    expect(again.top).toHaveLength(0);
  });

  it("the model can take her profile down herself", async () => {
    await text(MODEL, "/my");
    expect(buttons(MODEL)).toContain(`ls:hide:${profileId}`);
    await press(MODEL, `ls:del:${profileId}`);
    const { getListing } = await import("@/server/listings");
    expect(await getListing(profileId)).toBeNull();
  });

  it("a model registering herself gives consent and goes straight to the 18+ step", async () => {
    await text(MODEL, "/join");
    await press(MODEL, "ls:kind:model");
    await press(MODEL, "ls:terms");
    await text(MODEL, "Вера");
    await text(MODEL, "26");
    await press(MODEL, "ls:city:moscow");
    await press(MODEL, "ls:skip");
    await text(MODEL, "русский");
    await text(MODEL, "Спокойная, люблю живопись, выставки и хорошую кухню.");
    await photo(MODEL, "v1");
    await press(MODEL, "ls:photos");
    await press(MODEL, "ls:ctme");
    await press(MODEL, "ls:vis:chat");
    await press(MODEL, "ls:submit");
    expect(lastText(MODEL)).toMatch(/18\+/);
    await photo(MODEL, "id-card");
    const { listPendingListings } = await import("@/server/listings");
    const pending = await listPendingListings();
    expect(pending).toHaveLength(1);
    expect(pending[0]).toMatchObject({ owner_tg_id: MODEL, model_tg_id: MODEL });
  });

  it("a refund notice mid-form passes on to the refund handler", async () => {
    const seen: string[] = [];
    bot.on("message:refunded_payment", (ctx) => {
      seen.push(ctx.message.refunded_payment.telegram_payment_charge_id);
    });
    const who = 6000;
    await text(who, "/join");
    await press(who, "ls:kind:model");
    await press(who, "ls:terms");
    const before = sent(who).length;
    await bot.handleUpdate({
      update_id: upd++,
      message: {
        message_id: msgId++,
        date: 0,
        chat: chat(who),
        from: user(who),
        refunded_payment: {
          currency: "XTR",
          total_amount: 100,
          invoice_payload: "x",
          telegram_payment_charge_id: "ch-refund",
        },
      },
    } as never);
    expect(seen).toEqual(["ch-refund"]);
    expect(sent(who).slice(before).join("\n")).not.toMatch(/Пришлите текст/);
  });

  it("walks an English-speaking model through the form in English", async () => {
    const EN = 5000;
    await text(EN, "/join");
    expect(lastText(EN)).toMatch(/Place a profile/);
    expect(lastText(EN)).toMatch(/Placement for 30 days/);
    await press(EN, "ls:kind:model");
    expect(lastText(EN)).toMatch(/Profile placement rules/);
    await press(EN, "ls:terms");
    expect(lastText(EN)).toMatch(/Step 1 of 9 · Your name/);
    await text(EN, "Mia");
    await text(EN, "twenty");
    expect(lastText(EN)).toMatch(/as a number/);
    await text(EN, "25");
    expect(lastText(EN)).toMatch(/Your city/);
    expect(buttons(EN)).toContain("ls:city:dubai");
    await press(EN, "ls:city:dubai");
    await press(EN, "ls:skip");
    await text(EN, "English, Arabic");
    await text(EN, "Message me on whatsapp for rates");
    expect(lastText(EN)).toMatch(/Please rewrite it/);
    await text(EN, "I love art galleries, quiet dinners and long walks by the sea.");
    await photo(EN, "e1");
    await new Promise((r) => setTimeout(r, 1400));
    expect(lastText(EN)).toMatch(/Photos: 1/);
    await press(EN, "ls:photos");
    await text(EN, "@ab");
    expect(lastText(EN)).toMatch(/Please check the contacts/);
    await text(EN, "@mia_dubai");
    expect(lastText(EN)).toMatch(/Who sees the contacts/);
    await press(EN, "ls:vis:chat");
    expect(lastText(EN)).toMatch(/This is how the profile will look/);
    expect(lastText(EN)).toMatch(/Dubai/);
    await press(EN, "ls:submit");
    expect(lastText(EN)).toMatch(/18\+ age confirmation/);
    await photo(EN, "id-en");
    expect(lastText(EN)).toMatch(/Document received/);
    await text(EN, "/my");
    expect(lastText(EN)).toMatch(/in moderation/);
    for (const line of sent(EN)) expect(line).not.toMatch(/[А-Яа-яЁё]/);
  });

  it("speaks Arabic to an Arabic-speaking partner", async () => {
    const AR = 5001;
    await text(AR, "/join");
    expect(lastText(AR)).toMatch(/انشر ملفًا/);
    await press(AR, "ls:cancel");
    expect(lastText(AR)).toMatch(/تم الإلغاء/);
    await text(AR, "/my");
    expect(lastText(AR)).toMatch(/ليس لديك ملفات/);
    expect(sent(AR).join("\n")).not.toMatch(/[А-Яа-яЁё]/);
  });
});
