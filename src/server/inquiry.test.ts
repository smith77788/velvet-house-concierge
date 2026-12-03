import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  allowSubmission,
  deliverInquiry,
  formatNewBotUser,
  newBotUserKeyboard,
  startSourceLabel,
  formatInquiry,
  inquirySchema,
  inquiryIdempotencyKey,
  leadKeyboard,
  guestBlockedAlert,
  clientChatUrl,
  clientText,
  guestLocale,
  CLIENT_TEXT,
  MAX_TRACKED_SUBMISSION_KEYS,
} from "./inquiry";
import { referralText, REFERRAL_TEXT } from "./loyalty";

describe("guest-facing bot texts", () => {
  it("picks ru / en / ar from request locales and Telegram language codes", () => {
    expect(guestLocale(undefined)).toBe("ru");
    expect(guestLocale("ru-RU")).toBe("ru");
    expect(guestLocale("ar")).toBe("ar");
    expect(guestLocale("ar-AE")).toBe("ar");
    expect(guestLocale("en-US")).toBe("en");
    expect(guestLocale("de")).toBe("en");
  });

  it("answers Arabic guests in Arabic for every status text", () => {
    for (const kind of Object.keys(CLIENT_TEXT) as (keyof typeof CLIENT_TEXT)[]) {
      expect(clientText(kind, "ar")).toBe(CLIENT_TEXT[kind].ar);
      expect(clientText(kind, "ar-SA")).toBe(CLIENT_TEXT[kind].ar);
      expect(clientText(kind, "en")).toBe(CLIENT_TEXT[kind].en);
      expect(clientText(kind, null)).toBe(CLIENT_TEXT[kind].ru);
    }
    expect(referralText("thanks", "ar")).toBe(REFERRAL_TEXT.thanks.ar);
    expect(referralText("linked", "en-GB")).toBe(REFERRAL_TEXT.linked.en);
    expect(referralText("linked", "ru")).toBe(REFERRAL_TEXT.linked.ru);
  });
});

const cb = (b: object) => ("callback_data" in b ? String(b.callback_data) : "");

const base = { name: "Иван", city: "Москва", method: "telegram", contact: "@ivan", locale: "ru" };

describe("inquirySchema", () => {
  it("trims and validates required fields", () => {
    expect(inquirySchema.safeParse({ ...base, name: "  " }).success).toBe(false);
    expect(inquirySchema.parse({ ...base, name: "  Иван  " }).name).toBe("Иван");
  });

  it("coerces an unknown contact method", () => {
    expect(inquirySchema.parse({ ...base, method: "pigeon" }).method).toBe("telegram");
  });
});

describe("formatInquiry", () => {
  it("escapes user-provided HTML", () => {
    const text = formatInquiry(inquirySchema.parse({ ...base, notes: "<b>x</b> & y" }));
    expect(text).toContain("&lt;b&gt;x&lt;/b&gt; &amp; y");
    expect(text).not.toContain("<b>x</b>");
  });

  it("shows a calendar day with its weekday and keeps free text as is", () => {
    expect(formatInquiry(inquirySchema.parse({ ...base, date: "2026-10-17" }))).toContain(
      "Дата: сб, 17 октября",
    );
    expect(formatInquiry(inquirySchema.parse({ ...base, date: "на выходных" }))).toContain(
      "Дата: на выходных",
    );
  });

  it("renders the structured matching brief separately from free-form notes", () => {
    const text = formatInquiry(
      inquirySchema.parse({
        ...base,
        brief: {
          city: "dubai",
          date: "2026-10-20",
          budget: "up to 700$",
          services: ["social-companionship"],
          locale: "en",
        },
        notes: "quiet evening",
      }),
    );
    expect(text).toContain("Контекст подбора:");
    expect(text).toContain("Город: dubai");
    expect(text).toContain("Услуги: social-companionship");
    expect(text).toContain("Комментарий:");
  });
});

describe("formatNewBotUser", () => {
  it("escapes the profile and includes the start source", () => {
    const text = formatNewBotUser(
      {
        id: 42,
        first_name: "<Анна>",
        username: "anna_test",
        language_code: "ru",
        is_premium: true,
      },
      "p_<id>",
    );
    expect(text).toContain("Новый пользователь бота");
    expect(text).toContain("&lt;Анна&gt;");
    expect(text).toContain("@anna_test");
    expect(text).toContain("p_&lt;id&gt;");
    expect(text).not.toContain("<Анна>");
  });
});

describe("newBotUserKeyboard", () => {
  const id = "123e4567-e89b-12d3-a456-426614174000";
  const data = (kb: ReturnType<typeof newBotUserKeyboard>) =>
    kb.inline_keyboard
      .flat()
      .map((b) =>
        "callback_data" in b ? b.callback_data : "web_app" in b ? b.web_app.url : b.url,
      );

  it("offers the card, a chat, a hello, access, a reminder and the black list", () => {
    const all = data(newBotUserKeyboard(5150472908, id, "https://app.test", "@Evgenii_G"));
    expect(all).toEqual([
      `https://app.test/admin?client=${id}`,
      `inbox:show:${id}`,
      `nu:hi:${id}`,
      `nu:take:${id}`,
      "club:bill:5150472908:all",
      "club:grant:5150472908:30:all",
      `nu:rem:${id}`,
      `nu:block:5150472908:${id}`,
      "https://t.me/Evgenii_G",
    ]);
    for (const d of all) expect(d.startsWith("https") || Buffer.byteLength(d) <= 64).toBe(true);
  });

  it("asks before the black list and keeps access buttons without a CRM card", () => {
    expect(data(newBotUserKeyboard(42, id, "", null, true))).toEqual([
      `nu:blk:${id}`,
      `nu:menu:42:${id}`,
    ]);
    expect(data(newBotUserKeyboard(42, null, "https://app.test", "bad name"))).toEqual([
      "club:bill:42:all",
      "club:grant:42:30:all",
    ]);
  });
});

describe("allowSubmission", () => {
  it("limits bursts per key", () => {
    const t = 1_000_000;
    const results = Array.from({ length: 6 }, () => allowSubmission("k1", t));
    expect(results).toEqual([true, true, true, true, true, false]);
    expect(allowSubmission("k2", t)).toBe(true);
    expect(allowSubmission("k1", t + 11 * 60 * 1000)).toBe(true);
  });

  it("evicts old active keys instead of growing without a bound", () => {
    const t = 2_000_000;
    const key = "bounded-original";
    for (let i = 0; i < 5; i++) expect(allowSubmission(key, t)).toBe(true);
    for (let i = 0; i < MAX_TRACKED_SUBMISSION_KEYS; i++) {
      expect(allowSubmission(`rotating-${i}`, t)).toBe(true);
    }
    // The original key was evicted under pressure, so it starts a fresh window.
    expect(allowSubmission(key, t)).toBe(true);
  });
});

describe("deliverInquiry", () => {
  const fetchMock = vi.fn();
  beforeEach(() => {
    vi.stubGlobal("fetch", fetchMock);
    fetchMock.mockReset();
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    delete process.env.BOT_TOKEN;
    delete process.env.ADMIN_IDS;
  });

  it("is not ok when nothing can receive the lead", async () => {
    const r = await deliverInquiry(inquirySchema.parse(base));
    expect(r).toEqual({ ok: false, stored: false, notified: 0 });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("notifies every admin through the Bot API", async () => {
    process.env.BOT_TOKEN = "1:abc";
    process.env.ADMIN_IDS = "10,20";
    fetchMock
      .mockResolvedValueOnce(new Response("{}", { status: 200 }))
      .mockResolvedValueOnce(new Response("{}", { status: 403 }));
    vi.spyOn(console, "error").mockImplementation(() => {});
    const r = await deliverInquiry(inquirySchema.parse(base));
    expect(r).toEqual({ ok: true, stored: false, notified: 1 });
    const body = JSON.parse(fetchMock.mock.calls[0][1].body);
    expect(body).toMatchObject({ chat_id: 10, parse_mode: "HTML" });
  });

  it("accepts the request when the only manager copy is queued for a retry", async () => {
    vi.useFakeTimers();
    process.env.BOT_TOKEN = "1:abc";
    process.env.ADMIN_IDS = "10";
    fetchMock.mockResolvedValue(new Response("{}", { status: 502 }));
    vi.spyOn(console, "error").mockImplementation(() => {});
    const r = await deliverInquiry(inquirySchema.parse({ ...base, idempotencyKey: "queued-1" }));
    expect(r).toEqual({ ok: true, stored: false, notified: 0, queued: 1 });
    fetchMock.mockResolvedValue(new Response("{}", { status: 200 }));
    await vi.advanceTimersByTimeAsync(10_000);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    vi.useRealTimers();
  });

  it("does not notify twice for the same idempotency key", async () => {
    process.env.BOT_TOKEN = "1:abc";
    process.env.ADMIN_IDS = "10";
    fetchMock.mockResolvedValue(new Response("{}", { status: 200 }));
    const request = inquirySchema.parse({ ...base, idempotencyKey: "retry-key-1" });

    const first = await deliverInquiry(request);
    const second = await deliverInquiry(request);
    expect(first).toMatchObject({ ok: true });
    expect(first.duplicate).toBeUndefined();
    expect(second).toMatchObject({ ok: true, duplicate: true });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});

describe("inquiryIdempotencyKey", () => {
  it("is stable for a retry and changes when the request changes", () => {
    const inquiry = inquirySchema.parse({ ...base });
    expect(inquiryIdempotencyKey(inquiry, 42)).toBe(inquiryIdempotencyKey(inquiry, 42));
    expect(inquiryIdempotencyKey(inquiry, 42)).not.toBe(
      inquiryIdempotencyKey({ ...inquiry, city: "Дубай" }, 42),
    );
    expect(inquiryIdempotencyKey(inquiry, 42)).not.toBe(
      inquiryIdempotencyKey(
        {
          ...inquiry,
          brief: { city: "dubai", services: ["social-companionship"], locale: "en" },
        },
        42,
      ),
    );
    expect(inquiryIdempotencyKey(inquiry, 42)).not.toContain(inquiry.contact);
  });
});

describe("leadKeyboard", () => {
  const id = "00000000-0000-4000-8000-000000000000";
  it("shows «Гость заблокировал бота» instead of the bot answer buttons", () => {
    const kb = leadKeyboard(id, "new", "https://t.me/guest", true, true);
    const flat = kb.inline_keyboard.flat();
    expect(flat[0]).toEqual({
      text: "🚫 Гость заблокировал бота",
      callback_data: `lead:blk:${id}`,
    });
    expect(
      flat.some((b) => "callback_data" in b && /lead:(reply|qr):/.test(b.callback_data!)),
    ).toBe(false);
    // A personal chat is another account: it stays, honestly labelled.
    expect(flat).toContainEqual({ text: "👤 Написать лично", url: "https://t.me/guest" });
    expect(flat.map(cb)).toContain(`lead:in_progress:${id}`);
    // A closed request gets its usual buttons.
    expect(leadKeyboard(id, "closed", null, true, true).inline_keyboard[0].map(cb)).toEqual([
      `lead:new:${id}`,
    ]);
    const alert = guestBlockedAlert(new Date("2026-12-03T12:53:00Z"));
    expect(alert).toContain("Гость заблокировал бота");
    expect(alert.length).toBeLessThanOrEqual(200);
  });
  it("offers the next statuses and fits Telegram's 64-byte callback limit", () => {
    const kb = leadKeyboard(id);
    const data = kb.inline_keyboard.flat().map(cb);
    expect(data).toEqual([`lead:in_progress:${id}`, `lead:closed:${id}`, `lead:lost:${id}`]);
    for (const d of data) expect(Buffer.byteLength(d)).toBeLessThanOrEqual(64);
    expect(leadKeyboard(id, "closed").inline_keyboard[0].map(cb)).toEqual([`lead:new:${id}`]);
  });

  it("puts «answer from the bot» first for a Telegram guest, while the request is open", () => {
    const kb = leadKeyboard(id, "new", "https://t.me/ivan_petrov", true);
    expect(kb.inline_keyboard[0]).toEqual([
      { text: "✍️ Ответить от бота", callback_data: `lead:reply:${id}` },
      { text: "⚡ Быстрый ответ", callback_data: `lead:qr:${id}` },
    ]);
    expect(kb.inline_keyboard[1]).toEqual([
      { text: "👤 Написать лично", url: "https://t.me/ivan_petrov" },
    ]);
    expect(Buffer.byteLength(`lead:reply:${id}`)).toBeLessThanOrEqual(64);
    expect(Buffer.byteLength(`lead:qr:${id}`)).toBeLessThanOrEqual(64);
    const closed = leadKeyboard(id, "closed", "https://t.me/ivan_petrov", true);
    expect(closed.inline_keyboard.flat().map(cb)).not.toContain(`lead:reply:${id}`);
    expect(closed.inline_keyboard.flat().map(cb)).not.toContain(`lead:qr:${id}`);
  });
});

describe("clientChatUrl", () => {
  it("prefers the verified Telegram username", () => {
    expect(clientChatUrl({ tg_username: "ivan_petrov", method: "phone", contact: "+7 999" })).toBe(
      "https://t.me/ivan_petrov",
    );
  });

  it("reads a typed Telegram handle or WhatsApp number", () => {
    expect(clientChatUrl({ method: "telegram", contact: "@ivan_petrov" })).toBe(
      "https://t.me/ivan_petrov",
    );
    expect(clientChatUrl({ method: "telegram", contact: "t.me/ivan_petrov" })).toBe(
      "https://t.me/ivan_petrov",
    );
    expect(clientChatUrl({ method: "whatsapp", contact: "+971 50 123 45 67" })).toBe(
      "https://wa.me/971501234567",
    );
  });

  it("gives no link for a phone, an email or a malformed handle", () => {
    expect(clientChatUrl({ method: "phone", contact: "+7 999 123-45-67" })).toBeNull();
    expect(clientChatUrl({ method: "email", contact: "a@b.c" })).toBeNull();
    expect(clientChatUrl({ method: "telegram", contact: "+7 999 123-45-67" })).toBeNull();
  });

  it("puts the chat button above the status buttons", () => {
    const id = "00000000-0000-4000-8000-000000000000";
    const kb = leadKeyboard(id, "new", "https://t.me/ivan_petrov");
    expect(kb.inline_keyboard[0]).toEqual([
      { text: "💬 Написать клиенту", url: "https://t.me/ivan_petrov" },
    ]);
    expect(kb.inline_keyboard.slice(1).flat().map(cb)).toEqual([
      `lead:in_progress:${id}`,
      `lead:closed:${id}`,
      `lead:lost:${id}`,
    ]);
  });
});

describe("startSourceLabel", () => {
  it("names where the guest came from", () => {
    const id = "123e4567-e89b-12d3-a456-426614174000";
    expect(startSourceLabel(`p_${id}`, "<Ева>")).toBe(
      "пришёл по ссылке на анкету <b>&lt;Ева&gt;</b>",
    );
    expect(startSourceLabel(`c_${id}`)).toBe("пришёл из канала на анкету");
    expect(startSourceLabel("ref_abcd2345")).toBe("по приглашению другого клиента");
    expect(startSourceLabel("src_vk")).toBe("рекламная ссылка <code>src_vk</code>");
    expect(startSourceLabel(null)).toBeNull();
    expect(formatNewBotUser({ id: 1 }, null, { newToday: 5 })).toContain(
      "Источник: нашёл бота сам",
    );
    expect(formatNewBotUser({ id: 1 }, null, { newToday: 5 })).toContain("Новых за сутки: 5");
  });
});
