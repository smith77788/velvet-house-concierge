/* eslint-disable @typescript-eslint/no-explicit-any */
import { describe, expect, test } from "vitest";
import { Bot } from "grammy";
import { registerProfileIntake } from "@/bot/intake";

// Drives the intake flow through grammY with the Telegram API stubbed out
// (no DATABASE_URL: publishing must refuse, everything else must work).

const bot = new Bot("1:test", {
  botInfo: { id: 1, is_bot: true, first_name: "b", username: "b" } as any,
});
const calls: { method: string; payload: any }[] = [];
let mid = 100;
bot.api.config.use(async (_prev, method, payload) => {
  calls.push({ method, payload });
  return { ok: true, result: method.startsWith("send") ? { message_id: ++mid } : true } as any;
});
registerProfileIntake(bot, { isAdmin: (id) => id === 5, webAppUrl: "https://x.example" });

const chat = { id: 5, type: "private", first_name: "A" };
const admin = { id: 5, is_bot: false, first_name: "A" };
const origin = (m: number) => ({
  type: "channel",
  chat: { id: -100, type: "channel", title: "Ch" },
  message_id: m,
  date: 0,
});
let uid = 1;
const msg = (m: any, from = admin) =>
  bot.handleUpdate({
    update_id: uid++,
    message: { message_id: uid, date: 0, chat, from, ...m },
  } as any);
const press = (data: string) =>
  bot.handleUpdate({
    update_id: uid++,
    callback_query: {
      id: "q",
      from: admin,
      chat_instance: "c",
      data,
      message: { message_id: 101, date: 0, chat },
    },
  } as any);
const photo = (id: string) => [{ file_id: id, file_unique_id: id, width: 1, height: 1 }];
const lastCall = (method: string) => calls.filter((c) => c.method === method).at(-1)!;

describe("profile intake", () => {
  test("forwarded album → one preview → edit → publish guard", async () => {
    await msg({
      media_group_id: "g",
      forward_origin: origin(10),
      photo: photo("p1"),
      caption: "🔥 Алина, 23\n📍 Тверь\nРост 168\nОбожаю музыку. Связь @m",
    });
    await msg({ media_group_id: "g", forward_origin: origin(11), photo: photo("p2") });
    await msg({
      media_group_id: "g",
      forward_origin: origin(12),
      video: { file_id: "v", file_unique_id: "v", width: 1, height: 1, duration: 1 },
    });
    await new Promise((r) => setTimeout(r, 1700));

    const previews = calls.filter((c) => c.method === "sendPhoto");
    expect(previews.length).toBe(1);
    const p = previews[0].payload;
    expect(p.photo).toBe("p1");
    expect(p.caption).toContain("<b>Алина</b>, 23");
    expect(p.caption).toContain("Фото: 2");
    expect(p.caption).toContain("пропущены: 1");
    expect(p.caption).toContain("Источник: -100 · альбом g · сообщения 10, 11, 12");
    expect(p.caption).toContain("Распознано:");
    expect(p.caption).toContain("контакты/ссылки");
    expect(p.caption).toContain("город не распознан");
    expect(p.caption).not.toContain("@m");
    const draftId = p.reply_markup.inline_keyboard[0][0].callback_data.split(":")[1];

    // Blocking error → publish refused with an alert.
    await press(`pf:${draftId}:pub`);
    expect(lastCall("answerCallbackQuery").payload.text).toContain("город");

    // Pick the city with a button, retype the bio.
    await press(`pf:${draftId}:edit`);
    await press(`pf:${draftId}:f:city`);
    await press(`pf:${draftId}:c:sochi`);
    await press(`pf:${draftId}:f:bio`);
    await msg({ text: "новое описание.   Вторая фраза 💫" });
    const updated = lastCall("sendPhoto").payload.caption;
    expect(updated).toContain("· Сочи");
    expect(updated).toContain("Новое описание. Вторая фраза");
    expect(updated).not.toContain("⛔");

    // Valid now, but no database in tests → refuses to pretend it saved.
    await press(`pf:${draftId}:pub`);
    expect(lastCall("answerCallbackQuery").payload.text).toContain("БД не подключена");
  });

  test("non-admin posts are ignored by intake", async () => {
    const before = calls.length;
    await msg(
      { forward_origin: origin(20), text: "Имя: Ева\nВозраст: 25\nГород: Казань" },
      {
        id: 9,
        is_bot: false,
        first_name: "X",
      },
    );
    expect(calls.length).toBe(before);
  });

  test("preview labels normalization warnings as suspicious", async () => {
    await msg({
      forward_origin: origin(30),
      text: "Имя: Ева\nВозраст: 66\nГород: Казань\nРост: 220",
    });
    const preview = lastCall("sendMessage").payload;
    expect(preview.text).toContain("Подозрительно:");
    expect(preview.text).toContain("возраст 66");
    expect(preview.text).toContain("рост 220");
  });

  test("normalized Arabic intake reaches a ready review state", async () => {
    await msg({
      forward_origin: origin(40),
      text: "الاسم: Alina\nالعمر: ٢٤ سنة\nالمدينة: دبي\nاللغات: English، العربية",
    });
    const preview = lastCall("sendMessage").payload;
    expect(preview.text).toContain("<b>Alina</b>, 24 · Дубай");
    expect(preview.text).toContain("Распознано:");
    expect(preview.text).not.toContain("Не хватает:");
    expect(preview.text).not.toContain("⛔ Исправьте:");
  });

  test("multi-city questionnaire keeps primary and secondary locations visible", async () => {
    await msg({
      forward_origin: origin(50),
      text: "Имя: Alina\nВозраст: 24\nГорода: Dubai, Abu Dhabi",
    });
    const preview = lastCall("sendMessage").payload;
    expect(preview.text).toContain("<b>Alina</b>, 24 · Дубай · Абу-Даби");
    expect(preview.text).not.toContain("⛔ Исправьте:");
  });

  test("stale draft buttons answer politely", async () => {
    await press("pf:deadbeef:pub");
    expect(lastCall("answerCallbackQuery").payload.text).toContain("устарел");
  });
});
