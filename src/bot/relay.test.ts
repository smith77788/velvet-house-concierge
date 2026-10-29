import { describe, expect, it } from "vitest";
import {
  ackText,
  describeMessage,
  fitConversation,
  isRelayableGuestMessage,
  isRelayableGuestUpdate,
  managerLinkKeyboard,
  quickReplyEditor,
  quickReplyLabel,
  smartSearchCard,
  taskReminderRecipients,
  taskReminderText,
} from "./relay";
import { offHoursText, crmSettings } from "@/server/crm-plus";
import { telegramIdentityKey } from "@/server/crm";

describe("guest auto-replies and inbox card", () => {
  it("answers in the guest's language, Arabic included", () => {
    expect(ackText("ar-SA")).toMatch(/الكونسيرج/);
    expect(ackText("en")).toMatch(/concierge/);
    expect(ackText(undefined)).toMatch(/консьержу/);
    expect(offHoursText(crmSettings({}), "ar")).toMatch(/الكونسيرج/);
    expect(offHoursText(crmSettings({}), "de")).toMatch(/concierge/);
  });

  it("drops the oldest messages so the inbox card fits one Telegram message", () => {
    const parts = ["a".repeat(3000), "b".repeat(1500), "c".repeat(1500)];
    const body = fitConversation(parts, 3500);
    expect(body.length).toBeLessThanOrEqual(3500);
    expect(body.startsWith("b")).toBe(true);
    expect(body.endsWith("c")).toBe(true);
  });
});

describe("describeMessage", () => {
  it("keeps text, caption and media kind for the archive", () => {
    expect(describeMessage({ text: "Привет" })).toEqual({
      text: "Привет",
      media: null,
      fileId: null,
    });
    expect(
      describeMessage({ caption: "фото", photo: [{ file_id: "s" }, { file_id: "big" }] }),
    ).toEqual({
      text: "фото",
      media: "фото",
      fileId: "big",
    });
    expect(describeMessage({ voice: { file_id: "v" } }).media).toBe("голосовое");
  });
});

describe("relay message boundary", () => {
  const opts = { isAdmin: (id?: number) => id === 7, controlTexts: ["☰ Меню", "⚙ Админка"] };
  const guest = { id: 42, is_bot: false };

  it("does not treat commands or reply-keyboard labels as concierge messages", () => {
    expect(isRelayableGuestMessage({ text: "/start" }, guest, "private", opts)).toBe(false);
    expect(isRelayableGuestMessage({ text: "  /help" }, guest, "private", opts)).toBe(false);
    expect(isRelayableGuestMessage({ text: "☰ Меню" }, guest, "private", opts)).toBe(false);
    expect(isRelayableGuestMessage({ text: " ⚙ Админка " }, guest, "private", opts)).toBe(false);
  });

  it("keeps service updates and inline-button updates outside message relay", () => {
    expect(isRelayableGuestMessage({ web_app_data: {} }, guest, "private", opts)).toBe(false);
    expect(isRelayableGuestMessage({ successful_payment: {} }, guest, "private", opts)).toBe(false);
    expect(isRelayableGuestMessage({ refunded_payment: {} }, guest, "private", opts)).toBe(false);
    expect(isRelayableGuestMessage({ invoice: {} }, guest, "private", opts)).toBe(false);
    expect(isRelayableGuestMessage({ pinned_message: {} }, guest, "private", opts)).toBe(false);
    expect(isRelayableGuestMessage({ new_chat_members: [] }, guest, "private", opts)).toBe(false);
    // A forwarded post is relayable only when it contains ordinary guest
    // content; the forwarding metadata alone is a service-shaped update.
    expect(
      isRelayableGuestMessage(
        { forward_origin: { type: "channel" }, text: "is she free?" },
        guest,
        "private",
        opts,
      ),
    ).toBe(true);
    expect(
      isRelayableGuestUpdate({ callback_query: { data: "gm:more" } }, guest, "private", opts),
    ).toBe(false);
  });

  it("keeps ordinary free text and media on the intentional concierge path", () => {
    expect(isRelayableGuestMessage({ text: "Нужна помощь с Дубаем" }, guest, "private", opts)).toBe(
      true,
    );
    expect(isRelayableGuestMessage({ photo: [{ file_id: "x" }] }, guest, "private", opts)).toBe(
      true,
    );
    expect(isRelayableGuestMessage({}, guest, "private", opts)).toBe(false);
    expect(isRelayableGuestMessage({ text: "hello" }, { id: 7 }, "private", opts)).toBe(false);
  });
});

describe("Telegram identity", () => {
  it("uses numeric Telegram id as the canonical key, with or without username", () => {
    expect(telegramIdentityKey({ id: 101, username: undefined })).toBe("telegram:101");
    expect(telegramIdentityKey({ id: 101, username: "same_name" })).toBe("telegram:101");
    expect(telegramIdentityKey({ id: 202 })).toBe("telegram:202");
    expect(telegramIdentityKey({ id: 101 })).not.toBe(telegramIdentityKey({ id: 202 }));
    expect(telegramIdentityKey(null)).toBeNull();
    expect(telegramIdentityKey(0)).toBeNull();
  });
});

describe("bot smart-search parity", () => {
  it("returns explainable filters and a safe catalogue link for supported queries", () => {
    const card = smartSearchCard(
      "брюнетка, Дубай, говорит по-английски завтра",
      "ru",
      "https://app.example.com",
      new Date("2026-10-18T10:00:00.000Z"),
    );
    expect(card?.text).toContain("город: Дубай");
    expect(card?.text).toContain("язык: Английский");
    expect(card?.catalogUrl).toContain("/profiles?");
    expect(card?.catalogUrl).toContain("city=dubai");
    expect(card?.catalogUrl).toContain("speaks=");
  });

  it("does not create a misleading URL when age or an unknown term is present", () => {
    const card = smartSearchCard(
      "Дубай, 25 yo, неизвестный район",
      "ru",
      "https://app.example.com",
    );
    expect(card).not.toBeNull();
    expect(card?.catalogUrl).toBeNull();
  });

  it("keeps a general conversational message on the normal relay path", () => {
    expect(smartSearchCard("Привет, как дела?", "ru", "https://app.example.com")).toBeNull();
  });
});

describe("task reminders", () => {
  it("deduplicates admin recipients while keeping an assignment private", () => {
    expect(taskReminderRecipients(null, [10, 10, 20])).toEqual([10, 20]);
    expect(taskReminderRecipients(20, [10, 20])).toEqual([20]);
  });

  it("escapes client and task text before using Telegram HTML", () => {
    expect(
      taskReminderText({
        display_name: "Иван <VIP>",
        tg_username: null,
        text: "Позвонить & уточнить",
      }),
    ).toBe("⏰ <b>Напоминание</b> · Иван &lt;VIP&gt;\nПозвонить &amp; уточнить");
  });
});

describe("manager links to the site", () => {
  const APP = "https://app.example";
  const PID = "0f8f3c1e-1111-4222-8333-444455556666";
  const first = (kb: ReturnType<typeof managerLinkKeyboard>) =>
    kb?.inline_keyboard[0][0] as { text: string; web_app: { url: string } };

  it("opens a site link inside Telegram, signed in", () => {
    const kb = managerLinkKeyboard({ text: `Посмотрите: ${APP}/profiles/${PID}.` }, APP);
    expect(first(kb).web_app.url).toBe(`${APP}/profiles/${PID}`);
    expect(first(kb).text).toContain("анкету");
    const caption = managerLinkKeyboard({ caption: `${APP}/premium` }, APP);
    expect(first(caption).web_app.url).toBe(`${APP}/premium`);
  });

  it("leaves plain replies and other sites alone", () => {
    expect(managerLinkKeyboard({ text: "Добрый вечер!" }, APP)).toBeUndefined();
    expect(managerLinkKeyboard({ text: "https://example.org/x" }, APP)).toBeUndefined();
    expect(managerLinkKeyboard({ text: `${APP}/profiles` }, "")).toBeUndefined();
  });
});

describe("quick replies", () => {
  it("numbers a template and keeps its button short", () => {
    expect(quickReplyLabel("Уточните дату", 0)).toBe("1. Уточните дату");
    const long = quickReplyLabel(`${"а".repeat(80)}\nвторая строка`, 2);
    expect(long.startsWith("3. ")).toBe(true);
    expect(long.endsWith("…")).toBe(true);
    expect(long.length).toBeLessThanOrEqual(44);
  });
});

describe("quick reply editor", () => {
  it("lists every phrase with a delete button and an add button", () => {
    const screen = quickReplyEditor(["Уточните дату", "Модель свободна <3"]);
    expect(screen.text).toContain("<b>2.</b> Модель свободна &lt;3");
    const data = screen.kb.inline_keyboard
      .flat()
      .map((b) => ("callback_data" in b ? b.callback_data : ""));
    expect(data).toEqual(["qr:del:0", "qr:del:1", "qr:add", "m:home"]);
  });

  it("says so when there are no phrases yet", () => {
    expect(quickReplyEditor([]).text).toContain("Фраз пока нет");
  });
});
