import { beforeEach, describe, expect, it, vi } from "vitest";
import { GrammyError } from "grammy";
import {
  apologizeForFailure,
  claimApology,
  FAILURE_TEXT,
  fallbackLocale,
  resetApologies,
  worthApologizing,
} from "./fallback";
import { QUOTE_PAY_TEXT } from "./club";
import { directChatInvite, editedRelayText, RELAY_TROUBLE } from "./relay";
import { FORGET_TEXT, isGuestContent, MENU_BUTTON_LABEL } from "./index";

const grammyError = (code: number, description: string) =>
  new GrammyError(description, { ok: false, error_code: code, description }, "sendMessage", {});

function fakeCtx(over: Record<string, unknown> = {}) {
  const sent: { chat: number; text: string }[] = [];
  const ctx = {
    from: { id: 7, is_bot: false, language_code: "en" },
    chat: { id: 7, type: "private" },
    api: {
      sendMessage: vi.fn(async (chat: number, text: string) => {
        sent.push({ chat, text });
        return {};
      }),
    },
    ...over,
  };
  return { ctx, sent };
}

describe("never silence when a handler fails", () => {
  beforeEach(() => resetApologies());

  it("tells the guest in their language, once a minute per chat", async () => {
    const { ctx, sent } = fakeCtx();
    await apologizeForFailure(ctx, new Error("db down"));
    await apologizeForFailure(ctx, new Error("db down"));
    expect(sent).toEqual([{ chat: 7, text: FAILURE_TEXT.en.message }]);
  });

  it("a failed payment handler says the money is not lost", async () => {
    const { ctx, sent } = fakeCtx({
      from: { id: 8, is_bot: false, language_code: "ar" },
      chat: { id: 8, type: "private" },
      message: { successful_payment: { total_amount: 100 } },
    });
    await apologizeForFailure(ctx, new Error("boom"));
    expect(sent[0].text).toBe(FAILURE_TEXT.ar.payment);
  });

  it("a failed payment check is still answered, so Telegram doesn't time out", async () => {
    const answer = vi.fn(async () => true);
    const { ctx, sent } = fakeCtx({
      preCheckoutQuery: { id: "q" },
      answerPreCheckoutQuery: answer,
    });
    await apologizeForFailure(ctx, new Error("boom"));
    expect(answer).toHaveBeenCalledWith(false, { error_message: FAILURE_TEXT.en.checkout });
    expect(sent).toEqual([]);
  });

  it("a button gets a toast; if it was answered already, a chat message instead", async () => {
    const toast = vi.fn(async () => true);
    const first = fakeCtx({ callbackQuery: { id: "1" }, answerCallbackQuery: toast });
    await apologizeForFailure(first.ctx, new Error("x"));
    expect(toast).toHaveBeenCalledWith({ text: FAILURE_TEXT.en.button });
    expect(first.sent).toEqual([]);

    const answered = vi.fn(async () => {
      throw new Error("query is too old");
    });
    const second = fakeCtx({
      chat: { id: 9, type: "private" },
      callbackQuery: { id: "2" },
      answerCallbackQuery: answered,
    });
    await apologizeForFailure(second.ctx, new Error("x"));
    expect(second.sent.map((s) => s.text)).toEqual([FAILURE_TEXT.en.message]);
  });

  it("stays quiet where a message can't help", async () => {
    expect(worthApologizing(grammyError(403, "Forbidden: bot was blocked by the user"))).toBe(
      false,
    );
    expect(worthApologizing(grammyError(429, "Too Many Requests"))).toBe(false);
    expect(worthApologizing(grammyError(400, "Bad Request: message is not modified"))).toBe(false);
    expect(worthApologizing(grammyError(400, "Bad Request: chat not found"))).toBe(false);
    expect(worthApologizing(grammyError(400, "Bad Request: can't parse entities"))).toBe(true);
    expect(worthApologizing(new Error("connection refused"))).toBe(true);

    const group = fakeCtx({ chat: { id: -100, type: "supergroup" } });
    await apologizeForFailure(group.ctx, new Error("x"));
    const bot = fakeCtx({ from: { id: 5, is_bot: true } });
    await apologizeForFailure(bot.ctx, new Error("x"));
    expect([...group.sent, ...bot.sent]).toEqual([]);
  });

  it("never throws itself", async () => {
    const { ctx } = fakeCtx({
      api: {
        sendMessage: async () => {
          throw new Error("network");
        },
      },
    });
    await expect(apologizeForFailure(ctx, new Error("x"))).resolves.toBeUndefined();
    await expect(apologizeForFailure(null, new Error("x"))).resolves.toBeUndefined();
  });

  it("throttles per chat and lets the next minute through", () => {
    expect(claimApology(1, 0)).toBe(true);
    expect(claimApology(1, 59_000)).toBe(false);
    expect(claimApology(2, 59_000)).toBe(true);
    expect(claimApology(1, 60_000)).toBe(true);
  });

  it("reads the language like the rest of the bot", () => {
    expect(fallbackLocale("ru-RU")).toBe("ru");
    expect(fallbackLocale("ar")).toBe("ar");
    expect(fallbackLocale("de")).toBe("en");
    expect(fallbackLocale(undefined)).toBe("ru");
  });
});

describe("guest copy added in this pass is complete in every language", () => {
  const tables = { FAILURE_TEXT, QUOTE_PAY_TEXT, RELAY_TROUBLE, FORGET_TEXT };
  for (const [name, table] of Object.entries(tables)) {
    it(name, () => {
      const keys = Object.keys(table.ru).sort();
      for (const locale of ["en", "ar"] as const) {
        expect(Object.keys(table[locale]).sort()).toEqual(keys);
        for (const v of Object.values(table[locale] as Record<string, string>))
          expect(v).not.toMatch(/[А-Яа-яЁё]/);
      }
    });
  }

  it("guests never see internal words", () => {
    for (const t of [QUOTE_PAY_TEXT, RELAY_TROUBLE])
      for (const locale of ["ru", "en", "ar"] as const)
        for (const v of Object.values(t[locale] as Record<string, string>))
          expect(v).not.toMatch(/\bquote\b|inbox/i);
  });

  it("the menu button has a label per language", () => {
    expect(MENU_BUTTON_LABEL).toEqual({ ru: "Открыть", en: "Open", ar: "افتح" });
  });
});

describe("relay details", () => {
  it("invites to a private chat with a link or a tappable mention", () => {
    const withUsername = directChatInvite("en", "Kate", "kate_c", 1);
    expect(withUsername.html).toBe(
      "✦ Concierge Kate is ready to continue with you in a private chat: https://t.me/kate_c",
    );
    const noName = directChatInvite("ru", "", undefined, 42);
    expect(noName.html).toBe(
      '✦ Консьерж готов продолжить с вами в личном чате: <a href="tg://user?id=42">написать</a>',
    );
    expect(directChatInvite("ar", "<b>", undefined, 1).html).toContain("&lt;b&gt;");
  });

  it("a long corrected message still fits one Telegram message, with valid HTML", () => {
    const card = editedRelayText("Ann", "ann", 5, "&".repeat(5000));
    expect(card.length).toBeLessThanOrEqual(4096);
    expect(card).toMatch(/(&amp;)+…\n\n<i>/);
    expect(editedRelayText("A<b>", undefined, 5, "hi")).toContain("A&lt;b&gt;");
  });

  it("knows a guest's message from a service message", () => {
    expect(isGuestContent({ text: "hi" })).toBe(true);
    expect(isGuestContent({ photo: [] })).toBe(true);
    expect(isGuestContent({ voice: {} })).toBe(true);
    expect(isGuestContent({ successful_payment: {} })).toBe(false);
    expect(isGuestContent({ web_app_data: {} })).toBe(false);
    expect(isGuestContent({ pinned_message: {} })).toBe(false);
  });
});
