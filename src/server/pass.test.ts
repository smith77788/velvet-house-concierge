import { describe, expect, it } from "vitest";
import { chatRef, parseList, showcaseMessage, welcomeMessage, type Resource } from "./pass";

// «Пропуск по списку»: reading whatever list the owner has, chat references,
// and the texts people see.

describe("parseList", () => {
  it("reads IDs, usernames, links, phones and e-mails from a pasted column or CSV", () => {
    const p = parseList(
      [
        "Имя,Username,ID",
        "Андрей,@andrey_k,123456789",
        "t.me/boris_v",
        "https://t.me/Gleb_Mx/",
        "tg://user?id=55555",
        "+7 (999) 123-45-67",
        "79991112233",
        "anna@example.com",
        "lonely_name",
      ].join("\n"),
    );
    expect(p.ids.sort()).toEqual([123456789, 55555].sort());
    expect(p.usernames.sort()).toEqual(["andrey_k", "boris_v", "gleb_mx", "lonely_name"]);
    expect(p.phones).toContain("79991112233");
    expect(p.emails).toEqual(["anna@example.com"]);
  });

  it("does not take a header word or a word in a row for a username", () => {
    const p = parseList("username\nАндрей andrey");
    expect(p.usernames).toEqual([]);
  });

  it("reads Telegram Desktop's chat export, ignoring message ids and dates", () => {
    const json = JSON.stringify({
      name: "Чат",
      messages: [
        { id: 987654, date: "2026-10-01", from_id: "user111222333", text: "привет" },
        { id: 987655, actor_id: "user444555666", action: "join_group_by_request" },
        { id: 987656, from_id: "channel1001", text: "пост" },
      ],
    });
    const p = parseList(json);
    expect(p.ids.sort()).toEqual([111222333, 444555666]);
  });
});

describe("chatRef", () => {
  it("accepts @name, a t.me link and a numeric ID", () => {
    expect(chatRef("@trump_club")).toBe("@trump_club");
    expect(chatRef("https://t.me/trump_club")).toBe("@trump_club");
    expect(chatRef("-1001234567890")).toBe(-1001234567890);
    expect(chatRef("https://t.me/+AbCdEf")).toBeNull();
  });
});

const res = (id: string, title: string): Resource => ({
  id,
  chatId: `-100${id}`,
  title,
  kind: "channel",
  inviteLink: `https://t.me/+link${id}`,
  active: true,
  quorum: null,
  opensAt: null,
  openedAt: null,
});

describe("texts", () => {
  it("welcome names the resource, offers the others and always has «Не писать мне»", () => {
    const m = welcomeMessage(res("1", "Клуб"), [res("2", "Анонсы")], "Андрей Петров", "ru");
    expect(m.text).toContain("Андрей, добро пожаловать");
    expect(m.text).toContain("«Клуб»");
    expect(m.text).toContain("другие наши пространства");
    const buttons = m.reply_markup.inline_keyboard.flat();
    expect(buttons.map((b) => b.text)).toEqual(["✦ Анонсы", "Не писать мне"]);
  });

  it("a premiere's welcome and button show the live count", () => {
    const p = { ...res("3", "Дубай"), quorum: 50 };
    const m = welcomeMessage(p, [], "", "ru", {
      waiting: 37,
      cities: [{ slug: "dubai", name: "Дубай" }],
    });
    expect(m.text).toContain("премьеру «Дубай»: сейчас 37 из 50");
    expect(m.text).toContain("какой город вам ближе");
    expect(m.reply_markup.inline_keyboard.flat()[0]).toMatchObject({
      callback_data: "pass_city:3:dubai",
    });
    const sc = showcaseMessage([p], new Map([["3", 37]]));
    expect(sc.reply_markup.inline_keyboard.flat()[0].text).toBe("✦ Дубай · 37/50");
    expect(sc.text).toContain("откроется всем записавшимся одновременно");
  });

  it("showcase has one button per resource and no explicit content", () => {
    const m = showcaseMessage([res("1", "Клуб"), res("2", "Анонсы")]);
    expect(m.reply_markup.inline_keyboard.flat()).toHaveLength(2);
    expect(m.text).toContain("без ожидания");
  });
});
