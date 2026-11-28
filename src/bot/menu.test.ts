/* eslint-disable @typescript-eslint/no-explicit-any */
import { beforeEach, describe, expect, test, vi } from "vitest";
import { Bot } from "grammy";

// In-memory stand-in for the Postgres layer, so the menu runs end to end.
const store = vi.hoisted(() => ({
  profiles: [] as any[],
  leads: [] as any[],
  settings: {} as Record<string, string>,
  owner: true,
  photosDeleted: [] as string[],
}));

vi.mock("@/server/intake-drafts", () => ({
  saveIntakeDraft: async () => {},
  loadIntakeDraft: async () => null,
  deleteIntakeDraft: async () => {},
}));
vi.mock("@/server/db", () => ({
  dbAvailable: () => true,
  listProfiles: async () => store.profiles,
  getProfileById: async (id: string) => store.profiles.find((p) => p.id === id) ?? null,
  updateProfile: async (id: string, patch: any) =>
    Object.assign(
      store.profiles.find((p) => p.id === id),
      patch,
    ),
  deleteProfile: async (id: string) => {
    store.profiles = store.profiles.filter((p) => p.id !== id);
    return ["a.jpg"];
  },
  listPhotos: async () => [],
  listLeads: async () => store.leads,
  getLeadById: async (id: string) => store.leads.find((l) => l.id === id) ?? null,
  updateLeadStatus: async (id: string, status: string) => {
    const lead = store.leads.find((l) => l.id === id);
    const changed = lead.status !== status;
    lead.status = status;
    return changed;
  },
  getSettings: async () => store.settings,
  setSetting: async (k: string, v: string) => {
    store.settings[k] = v;
  },
  insertProfile: async () => "x",
  addPhoto: async () => {},
  deletePhotosOf: async () => [],
  findProfileBySource: async () => null,
  setProfileTop: async (id: string, days: number) => {
    const p = store.profiles.find((x) => x.id === id);
    p.top_until = days > 0 ? new Date(Date.now() + days * 864e5).toISOString() : null;
  },
}));
vi.mock("@/server/uploads", () => ({
  savePhoto: async () => "f.jpg",
  deletePhotoFiles: async (names: string[]) => {
    store.photosDeleted.push(...names);
  },
}));

const { registerAdminMenu, registerStaleAdminButton, MENU_BUTTON, ADMIN_BUTTON_GONE } =
  await import("./menu");
const { registerProfileIntake } = await import("./intake");

const P1 = "11111111-1111-1111-1111-111111111111";
const L1 = "22222222-2222-2222-2222-222222222222";

const bot = new Bot("1:test", {
  botInfo: { id: 1, is_bot: true, first_name: "b", username: "b" } as any,
});
const calls: { method: string; payload: any }[] = [];
let mid = 100;
bot.api.config.use(async (_prev, method, payload) => {
  calls.push({ method, payload });
  return { ok: true, result: method.startsWith("send") ? { message_id: ++mid } : true } as any;
});
registerStaleAdminButton(bot, (id) => id === 5);
registerAdminMenu(bot, {
  isAdmin: (id) => id === 5,
  isOwner: () => store.owner,
  webAppUrl: "https://app.example",
  statusText: async () => "<b>Состояние бота</b>",
});
registerProfileIntake(bot, { isAdmin: (id) => id === 5, webAppUrl: "" });

const chat = { id: 5, type: "private", first_name: "A" };
const admin = { id: 5, is_bot: false, first_name: "A" };
let uid = 1;
const say = (text: string, from = admin) =>
  bot.handleUpdate({
    update_id: uid++,
    message: {
      message_id: uid,
      date: 0,
      chat,
      from,
      text,
      ...(text.startsWith("/")
        ? { entities: [{ type: "bot_command", offset: 0, length: text.split(" ")[0].length }] }
        : {}),
    },
  } as any);
const press = (data: string) =>
  bot.handleUpdate({
    update_id: uid++,
    callback_query: {
      id: "q",
      from: admin,
      chat_instance: "c",
      data,
      message: { message_id: 101, date: 0, chat, text: "menu" },
    },
  } as any);
const last = (method: string) => calls.filter((c) => c.method === method).at(-1)!;
const buttons = (payload: any): string[] =>
  payload.reply_markup.inline_keyboard.flat().map((b: any) => b.text);

beforeEach(() => {
  calls.length = 0;
  store.profiles = [
    {
      id: P1,
      name: "Алина",
      age: 23,
      city_slug: "moscow",
      languages: ["Русский"],
      interests: [],
      short_intro: "",
      bio: "Текст.",
      height_cm: 168,
      availability: "available",
      travel_available: true,
      featured: false,
      status: "published",
    },
  ];
  store.leads = [
    {
      id: L1,
      name: "Иван",
      city: "Москва",
      method: "telegram",
      contact: "@ivan",
      status: "new",
      profile_name: "Алина",
      tg_username: "ivan",
      created_at: "2026-10-11T10:00:00Z",
    },
  ];
  store.settings = {};
  store.owner = true;
});

describe("admin menu", () => {
  test("saves several trusted managers, rejects a typo without losing the list and removes contacts", async () => {
    await press("m:se:trusted_manager_contacts");
    await say("@Manager_One\nhttps://t.me/manager_two\n+7 999 123-45-67");
    expect(store.settings.trusted_manager_contacts).toBe(
      "@manager_one\n@manager_two\n+79991234567",
    );
    await press("m:se:trusted_manager_contacts");
    await say("@manager_one\nhttps://evil.com/manager_two");
    expect(last("sendMessage").payload.text).toContain("Контакт 2");
    expect(store.settings.trusted_manager_contacts).toContain("@manager_two");
    await say("@manager_one");
    expect(store.settings.trusted_manager_contacts).toBe("@manager_one");
    await press("m:se:trusted_manager_contacts");
    await say("-");
    expect(store.settings.trusted_manager_contacts).toBe("");
  });

  test("rechecks owner permission when an already-open trusted list is submitted", async () => {
    store.settings.trusted_manager_contacts = "@original_manager";
    await press("m:se:trusted_manager_contacts");
    store.owner = false;
    await say("@another_manager");
    expect(last("sendMessage").payload.text).toContain("только владелец");
    expect(store.settings.trusted_manager_contacts).toBe("@original_manager");
  });

  test("configures a separate audience channel without changing the public channel", async () => {
    store.settings.info_channel = "@public_channel";
    await press("m:se:audience_alert_channel");
    await say("not a channel");
    expect(last("sendMessage").payload.text).toContain("@username");
    expect(store.settings.audience_alert_channel).toBeUndefined();
    await say("-10012345678");
    expect(store.settings.audience_alert_channel).toBe("-10012345678");
    expect(store.settings.info_channel).toBe("@public_channel");
  });

  test("rejects adjacent autopilot slots and lets the owner correct the same prompt", async () => {
    store.settings.ai_staff_post_times = "13:00, 19:00";
    await press("m:se:ai_staff_post_times");
    await say("23:59, 00:01");
    expect(last("sendMessage").payload.text).toContain("минимум 2 часа");
    expect(store.settings.ai_staff_post_times).toBe("13:00, 19:00");
    await say("01:00, 13:00, 19:00, 22:30");
    expect(store.settings.ai_staff_post_times).toBe("01:00, 13:00, 19:00, 22:30");
  });

  test("menu button opens the dashboard with counts", async () => {
    await say(MENU_BUTTON);
    const m = last("sendPhoto").payload;
    expect(m.photo).toBe("https://app.example/bot-ui/admin-menu-v2.jpg");
    expect(m.caption).toContain("Анкет: 1, на сайте: 1");
    expect(m.caption).toContain("Новых заявок: 1");
    expect(buttons(m)).toContain("📋 Анкеты (1)");
  });

  test("non-admins get no menu, only the guest keyboard back", async () => {
    await say(MENU_BUTTON, { id: 9, is_bot: false, first_name: "X" });
    const sent = calls.filter((c) => c.method === "sendMessage");
    expect(sent).toHaveLength(1);
    expect(sent[0].payload.text).toBe(ADMIN_BUTTON_GONE.ru);
    expect(sent[0].payload.reply_markup.keyboard.flat()[0].text).toBe("☰ Меню");
    expect(sent[0].payload.text).not.toContain("Анкет");
    expect(calls.filter((c) => c.method === "sendPhoto")).toHaveLength(0);
  });

  test("owner settings use their own artwork and caption", async () => {
    await press("m:more");
    const m = last("sendPhoto").payload;
    expect(m.photo).toBe("https://app.example/bot-ui/sections/admin-settings-v2.jpg");
    expect(m.caption).toContain("Настройки");
    expect(buttons(m)).toContain("« Меню");
  });

  test("profile list → card → hide → delete with confirmation", async () => {
    await press("m:pl:0");
    expect(buttons(last("editMessageText").payload)[0]).toBe("👁 Алина, 23 · Москва");

    await press(`m:p:${P1}`);
    expect(last("editMessageText").payload.text).toContain("<b>Алина</b>, 23 · Москва");

    await press(`m:pv:${P1}`);
    expect(store.profiles[0].status).toBe("draft");
    expect(buttons(last("editMessageText").payload)).toContain("👁 Показать на сайте");

    await press(`m:pf:${P1}`);
    expect(store.profiles[0].featured).toBe(true);

    await press(`m:ps:limited:${P1}`);
    expect(store.profiles[0].availability).toBe("limited");
    expect(buttons(last("editMessageText").payload)).toContain("✓ 🟡 По записи");

    await press(`m:pd:${P1}`);
    expect(last("editMessageText").payload.text).toContain("Удалить анкету");
    expect(store.profiles.length).toBe(1);
    await press(`m:pdy:${P1}`);
    expect(store.profiles.length).toBe(0);
    expect(store.photosDeleted).toContain("a.jpg");
  });

  test("raise to the top for 7 days, then take it out", async () => {
    await press(`m:p:${P1}`);
    expect(buttons(last("editMessageText").payload)).toContain("🔝 В топ на 7 дней");

    await press(`m:pt:7:${P1}`);
    expect(store.profiles[0].top_until).toBeTruthy();
    const card = last("editMessageText").payload;
    expect(card.text).toContain("🔝 В топе до");
    expect(buttons(card)).toContain("✖️ Убрать из топа");

    await press(`m:pt:0:${P1}`);
    expect(store.profiles[0].top_until).toBeNull();
  });

  test("channel button asks for the channel first", async () => {
    await press(`m:p:${P1}`);
    expect(buttons(last("editMessageText").payload)).toContain("📣 Опубликовать в канале");
    await press(`m:pa:${P1}`);
    expect(last("answerCallbackQuery").payload.text).toContain("укажите инфо-канал");
  });

  test("profile card exposes bot and app editors", async () => {
    await press(`m:p:${P1}`);
    const profileCard = last("editMessageText").payload;
    expect(buttons(profileCard)).toContain("✏️ Редактировать анкету");
    const appButton = profileCard.reply_markup.inline_keyboard
      .flat()
      .find((button: any) => button.text === "✏️ Изменить в приложении");
    expect(appButton.web_app.url).toBe(`https://app.example/admin?tab=profiles&profile=${P1}`);

    await press(`m:pe:${P1}`);
    const card = last("sendMessage").payload;
    expect(card.text).toContain("Редактирование анкеты");
    expect(buttons(card)).toContain("Город");
    expect(buttons(card)).toContain("« Готово");
  });

  test("changing city in the bot replaces the saved catalogue location", async () => {
    await press(`m:pe:${P1}`);
    const edit = last("sendMessage").payload;
    const cityButton = edit.reply_markup.inline_keyboard
      .flat()
      .find((button: any) => button.text === "Город");
    await press(cityButton.callback_data);
    const cityPicker = last("editMessageText").payload;
    const dubaiButton = cityPicker.reply_markup.inline_keyboard
      .flat()
      .find((button: any) => button.text === "Дубай");
    await press(dubaiButton.callback_data);
    const updatedEdit = last("editMessageText").payload;
    const doneButton = updatedEdit.reply_markup.inline_keyboard
      .flat()
      .find((button: any) => button.text === "« Готово");
    await press(doneButton.callback_data);
    const main = last("editMessageText").payload;
    const saveButton = main.reply_markup.inline_keyboard
      .flat()
      .find((button: any) => button.text === "✅ Сохранить");
    await press(saveButton.callback_data);
    const confirm = last("editMessageText").payload;
    const confirmButton = confirm.reply_markup.inline_keyboard
      .flat()
      .find((button: any) => button.text === "🚀 Подтвердить публикацию");
    await press(confirmButton.callback_data);

    expect(store.profiles[0].city_slug).toBe("dubai");
    expect(store.profiles[0].locations).toEqual([{ citySlug: "dubai", primary: true, order: 0 }]);
  });

  test("editing a hidden profile says that saving shows it on the site", async () => {
    store.profiles[0].status = "draft";
    await press(`m:pe:${P1}`);
    const edit = last("sendMessage").payload;
    const doneButton = edit.reply_markup.inline_keyboard
      .flat()
      .find((button: any) => button.text === "« Готово");
    await press(doneButton.callback_data);
    const card = last("editMessageText").payload;
    expect(buttons(card)).toContain("✅ Сохранить и показать");
    expect(buttons(card)).not.toContain("✅ Сохранить");
  });

  test("leads: open → take in work → close", async () => {
    await press("m:ll");
    expect(buttons(last("editMessageText").payload)[0]).toContain("🆕 Иван, Москва → Алина");
    await press(`m:l:${L1}`);
    expect(last("editMessageText").payload.text).toContain("@ivan");
    await press(`m:ls:in_progress:${L1}`);
    expect(store.leads[0].status).toBe("in_progress");
    await press(`m:ls:closed:${L1}`);
    expect(store.leads[0].status).toBe("closed");
  });

  test("settings: tap a field, type the value, see it saved", async () => {
    await press("m:st");
    expect(buttons(last("editMessageText").payload)).toContain("✏️ Telegram");
    await press("m:se:telegram");
    expect(last("sendMessage").payload.text).toContain("Telegram");
    await say("@velvet_manager");
    expect(store.settings.telegram).toBe("@velvet_manager");
    expect(last("sendMessage").payload.text).toContain("<b>@velvet_manager</b>");

    await press("m:se:email");
    await press("m:x");
    await say("ignored text");
    expect(store.settings.email).toBeUndefined();
  });

  test("an abandoned settings prompt does not swallow later text", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      await press("m:se:phone");
      vi.setSystemTime(Date.now() + 16 * 60 * 1000);
      await say("hello there");
      expect(store.settings.phone).toBeUndefined();
    } finally {
      vi.useRealTimers();
    }
  });

  test("brand: edit name from its own screen", async () => {
    await press("m:st:b");
    expect(buttons(last("editMessageText").payload)).toContain("✏️ Название");
    await press("m:se:brand_name");
    await say("Golden Dolls International");
    expect(store.settings.brand_name).toBe("Golden Dolls International");
  });

  test("site texts: section → text → edit EN → reset", async () => {
    await press("m:tx");
    expect(buttons(last("editMessageText").payload)).toContain("Главная");
    await press("m:ts:home:0");
    const list = last("editMessageText").payload;
    const first = list.reply_markup.inline_keyboard[0][0].callback_data as string;
    expect(first.startsWith("m:tk:home.")).toBe(true);
    const key = first.slice(5);

    await press(`m:te:en:${key}`);
    expect(last("sendMessage").payload.text).toContain("на английском");
    await say("Our own headline");
    expect(store.settings[`t:en:${key}`]).toBe("Our own headline");
    expect(last("sendMessage").payload.text).toContain("Our own headline");
    expect(buttons(last("sendMessage").payload)).toContain("↩︎ Вернуть исходный");

    await press(`m:tr:${key}`);
    expect(store.settings[`t:en:${key}`]).toBe("");
    expect(store.settings[`t:ru:${key}`]).toBe("");
  });

  test("unknown text keys are refused", async () => {
    await press("m:te:ru:no.such.key");
    expect(calls.some((c) => c.method === "sendMessage")).toBe(false);
  });

  test("status screen", async () => {
    await press("m:status");
    expect(last("editMessageText").payload.text).toContain("Состояние бота");
  });
});
