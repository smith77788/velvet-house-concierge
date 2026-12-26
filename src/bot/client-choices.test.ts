import { beforeEach, describe, expect, it, vi } from "vitest";
import { InlineKeyboard } from "grammy";
import {
  CHOICE_RE,
  choiceKeyboard,
  choiceText,
  moveChoices,
  replyKeyboardFor,
  resetChoices,
} from "./client-choices";
import { guestMenuKeyboard, guestMenuText } from "./guest-menu";

const ID = "0b5c2c1e-1b2a-4c3d-9e8f-0123456789ab";

describe("guest one-tap answers", () => {
  beforeEach(() => resetChoices());

  it("offers three neutral answers, not a confirmation", () => {
    const kb = choiceKeyboard("ru", ID);
    const buttons = kb.inline_keyboard.flat() as { text: string; callback_data: string }[];
    expect(buttons.map((b) => b.text)).toEqual([
      "💬 Уточнить детали",
      "📅 Другая дата",
      "❓ Есть вопрос",
    ]);
    for (const b of buttons) {
      expect(Buffer.byteLength(b.callback_data)).toBeLessThanOrEqual(64);
      expect(CHOICE_RE.test(b.callback_data)).toBe(true);
    }
    for (const l of ["ru", "en", "ar"] as const) expect(choiceText(l, "okSent")).toBeTruthy();
  });

  it("a link to the app wins over the answers", async () => {
    const link = new InlineKeyboard().webApp("✦ Открыть анкету", "https://a.example/profiles/x");
    expect(await replyKeyboardFor(ID, "ru", link)).toBe(link);
  });

  it("no database, no open request: no answers", async () => {
    expect(await replyKeyboardFor(ID, "ru", undefined)).toBeUndefined();
  });

  it("an operator's refusal can only offer a neutral question without an open request", async () => {
    const kb = await replyKeyboardFor(ID, "ru", undefined, "Нет, эта дата не подходит.");
    expect(kb?.inline_keyboard.flat().map((b) => b.text)).toEqual(["❓ Есть вопрос"]);
    expect(
      choiceKeyboard("ru", ID)
        .inline_keyboard.flat()
        .map((b) => b.text),
    ).not.toContain("✅ Подходит");
  });

  it("keeps independent message ids for different bots in the same guest chat", async () => {
    const api = { editMessageReplyMarkup: vi.fn(async () => true) };
    await moveChoices(api, 5, 10, true, 1);
    await moveChoices(api, 5, 20, true, 2);
    expect(api.editMessageReplyMarkup).not.toHaveBeenCalled();
    await moveChoices(api, 5, 11, true, 1);
    expect(api.editMessageReplyMarkup).toHaveBeenCalledOnce();
    expect(api.editMessageReplyMarkup).toHaveBeenCalledWith(5, 10, {
      reply_markup: { inline_keyboard: [] },
    });
  });

  it("only the latest manager message keeps the answers", async () => {
    const api = { editMessageReplyMarkup: vi.fn(async () => true) };
    await moveChoices(api, 5, 10, true);
    expect(api.editMessageReplyMarkup).not.toHaveBeenCalled();
    await moveChoices(api, 5, 11, true);
    expect(api.editMessageReplyMarkup).toHaveBeenCalledWith(5, 10, {
      reply_markup: { inline_keyboard: [] },
    });
    await moveChoices(api, 5, 12, false);
    expect(api.editMessageReplyMarkup).toHaveBeenLastCalledWith(5, 11, {
      reply_markup: { inline_keyboard: [] },
    });
    api.editMessageReplyMarkup.mockClear();
    await moveChoices(api, 5, 13, true);
    expect(api.editMessageReplyMarkup).not.toHaveBeenCalled();
  });
});

describe("open request in the guest menu", () => {
  it("names the request and adds «Мои заявки» for a client who has one", () => {
    const s = {
      access: null,
      level: null,
      news: null,
      openRequest: { about: "Анна · moscow", inProgress: true },
    };
    expect(guestMenuText("ru", s)).toContain("Ваша заявка (Анна · moscow): <b>в работе</b>");
    const kb = guestMenuKeyboard("ru", "https://a.example", s);
    expect(kb.inline_keyboard.flat().map((b) => b.text)).toContain("✦ Мои заявки");
    expect(guestMenuText("ru", { access: null, level: null, news: null })).not.toContain(
      "Ваша заявка",
    );
  });

  it("says «принята» before a manager took it", () => {
    expect(
      guestMenuText("en", {
        access: null,
        level: null,
        news: null,
        openRequest: { about: "", inProgress: false },
      }),
    ).toContain("Your request: <b>received</b>");
  });
});
