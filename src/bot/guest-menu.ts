import { InlineKeyboard, Keyboard, type Bot, type Context } from "grammy";
import { eveningButtonText } from "./evening";
import { BRAND } from "@/lib/site";
import { cityName } from "@/lib/cities";
import { dbAvailable } from "@/server/db";
import { ALL_CITIES, getAccess, untilText, type AccessGrant } from "@/server/club";
import { guestLocale } from "@/server/inquiry";
import { loyaltyState } from "@/server/loyalty";
import { alertsOn } from "@/server/profile-alerts";
import {
  getOnboardingPersona,
  setOnboardingPersona,
  type OnboardingPersona,
} from "@/server/onboarding";
import { paysupportText, sendClubOffer } from "./club";
import { sendGiftMenu } from "./gifts";
import { sendBrowseCities } from "./browse";
import { sendChatList } from "./model-chat";
import { sendBonus } from "./loyalty";
import { startJoin, sendMyListings } from "./listings";
import { toggleNews } from "./profile-alerts";
import { checkUsage } from "./verify";
import { recordBotError } from "./status";
import { addPrimaryWebApp, APP_BUTTON } from "./app-entry";
import { openRequestForTg } from "./client-choices";

// The guest's menu in the bot: everything the commands do, reachable by
// tapping. A persistent "☰ Menu" button under the message field opens it from
// anywhere in the chat; the menu itself is one message edited in place
// (home ⇄ more), and each section answers with its usual message.
//
// Callback data: "gm:<screen|action>".

type Lang = "ru" | "en" | "ar";
export type GuestPersona = OnboardingPersona;

/** The reply-keyboard button that opens the menu, per language. */
export const GUEST_MENU_BUTTON: Record<Lang, string> = {
  ru: "☰ Меню",
  en: "☰ Menu",
  ar: "☰ القائمة",
};

const T = {
  ru: {
    title: "меню",
    openRequest: (about: string, work: boolean) =>
      `✦ Ваша заявка${about ? ` (${about})` : ""}: <b>${work ? "в работе" : "принята"}</b>`,
    myRequests: "✦ Мои заявки",
    accessOn: (until: string, where: string) =>
      `🔒 Закрытый каталог: открыт <b>${until}</b> · ${where}`,
    accessOff: "🔒 Закрытый каталог: не подключён",
    all: "все города",
    level: (name: string) => `✦ Ваш статус: <b>${name}</b>`,
    hint: "Выберите раздел. Вопрос консьержу можно просто написать сюда сообщением.",
    modelHint: "Создайте анкету, следите за проверкой и отвечайте клиентам в анонимных чатах.",
    agencyHint:
      "Размещайте анкеты команды, отправляйте моделям ссылки на согласие и следите за заявками.",
    persona: "Сценарий: приватный подбор",
    pickerTitle: "Какой сценарий вам подходит?",
    pickerHint: "Выберите путь — меню и подсказки подстроятся. Сменить его можно в разделе «Ещё».",
    clientPath: "✨ Ищу приватный подбор",
    modelPath: "👤 Я модель",
    agencyPath: "🏢 Я агентство",
    managerPath: "🧭 Я менеджер",
    managerLocked:
      "Доступ менеджера выдаётся по личной ссылке-приглашению. Попросите её у владельца команды и откройте в Telegram.",
    moreTitle: "<b>Ещё</b>",
    moreHint:
      "Проверка подлинности аккаунтов и реквизитов, помощь с оплатой, ваши данные. " +
      "Моделям и агентствам: разместить анкету и управлять своими.",
    open: "✦ Открыть TRUMP CURVES",
    notClient: "👤 Я модель или агентство",
    openCabinet: `✦ Открыть кабинет ${BRAND.name}`,
    browse: "📸 Листать анкеты здесь, в чате",
    club: "🔒 Закрытый каталог",
    chats: "💬 Мои чаты",
    bonus: "✦ Статус и бонусы",
    gift: "🎁 Подарить доступ",
    share: "📤 Показать другу в чате",
    newsOn: "🔔 Новые анкеты: вкл",
    newsOff: "🔕 Новые анкеты: выкл",
    more: "⋯ Ещё",
    changePersona: "⇄ Сменить сценарий",
    check: "🛡 Проверить, что это мы",
    pay: "💳 Помощь с оплатой",
    join: "Разместить анкету",
    my: "Мои анкеты",
    vanish: "🫥 Исчезающий чат",
    recall: "↩ Я уже был вашим гостем",
    mirror: "🤖 Создать своего бота",
    quiet: "🔕 Тихие уведомления",
    signs: "🔣 Язык без слов",
    back: "← Назад",
    unavailable: "Раздел временно недоступен. Попробуйте позже.",
  },
  en: {
    title: "menu",
    openRequest: (about: string, work: boolean) =>
      `✦ Your request${about ? ` (${about})` : ""}: <b>${work ? "in progress" : "received"}</b>`,
    myRequests: "✦ My requests",
    accessOn: (until: string, where: string) =>
      `🔒 Private catalogue: open <b>${until}</b> · ${where}`,
    accessOff: "🔒 Private catalogue: not active",
    all: "all cities",
    level: (name: string) => `✦ Your status: <b>${name}</b>`,
    hint: "Choose a section. To ask the concierge anything, just write here.",
    modelHint: "Create your profile, follow verification and reply to clients in anonymous chats.",
    agencyHint: "Place your team's profiles, send consent links and follow incoming requests.",
    persona: "Path: private concierge",
    pickerTitle: "Which path fits you?",
    pickerHint: "Choose a path and the menu will adapt. You can change it later in More.",
    clientPath: "✨ I’m looking for a private match",
    modelPath: "👤 I’m a model",
    agencyPath: "🏢 I’m an agency",
    managerPath: "🧭 I’m a manager",
    managerLocked:
      "Manager access comes with a personal invitation link. Ask your team owner for it and open it in Telegram.",
    moreTitle: "<b>More</b>",
    moreHint:
      "Verify accounts and payment details, payment support, your data. " +
      "Models and agencies: submit a profile and manage yours.",
    open: "✦ Open TRUMP CURVES",
    notClient: "👤 I’m a model or an agency",
    openCabinet: `✦ Open ${BRAND.name} workspace`,
    browse: "📸 Browse profiles right here",
    club: "🔒 Private catalogue",
    chats: "💬 My chats",
    bonus: "✦ Status & perks",
    gift: "🎁 Gift access",
    share: "📤 Show a friend in chat",
    newsOn: "🔔 New profiles: on",
    newsOff: "🔕 New profiles: off",
    more: "⋯ More",
    changePersona: "⇄ Change path",
    check: "🛡 Verify it's us",
    pay: "💳 Payment support",
    join: "Submit a profile",
    my: "My profiles",
    vanish: "🫥 Vanishing chat",
    recall: "↩ I've been your guest before",
    mirror: "🤖 Create your own bot",
    quiet: "🔕 Quiet notifications",
    signs: "🔣 A language without words",
    back: "← Back",
    unavailable: "This section is temporarily unavailable. Please try later.",
  },
  ar: {
    title: "القائمة",
    openRequest: (about: string, work: boolean) =>
      `✦ طلبك${about ? ` (${about})` : ""}: <b>${work ? "قيد التنفيذ" : "مستلم"}</b>`,
    myRequests: "✦ طلباتي",
    accessOn: (until: string, where: string) =>
      `🔒 الكتالوج الخاص: مفتوح <b>${until}</b> · ${where}`,
    accessOff: "🔒 الكتالوج الخاص: غير مفعّل",
    all: "كل المدن",
    level: (name: string) => `✦ مستواك: <b>${name}</b>`,
    hint: "اختر قسمًا. ولسؤال الكونسيرج اكتب هنا رسالة عادية.",
    modelHint: "أنشئي ملفك وتابعي التحقق وتواصلي مع العملاء في محادثات مجهولة.",
    agencyHint: "أدِر ملفات فريقك وأرسل روابط الموافقة وتابع الطلبات.",
    persona: "المسار: الاختيار الخاص",
    pickerTitle: "أي مسار يناسبك؟",
    pickerHint: "اختر مسارك وسنكيّف القائمة. يمكنك تغييره لاحقًا من «المزيد».",
    clientPath: "✨ أبحث عن اختيار خاص",
    modelPath: "👤 أنا عارضة",
    agencyPath: "🏢 أنا وكالة",
    managerPath: "🧭 أنا مدير",
    managerLocked: "يُمنح وصول المدير عبر رابط دعوة شخصي من مالك الفريق.",
    moreTitle: "<b>المزيد</b>",
    moreHint:
      "التحقق من الحسابات وبيانات الدفع، المساعدة في الدفع، بياناتك. " +
      "للعارضات والوكالات: أضف ملفًا وأدِر ملفاتك.",
    open: "✦ افتح TRUMP CURVES",
    notClient: "👤 أنا عارضة أو وكالة",
    openCabinet: `✦ افتح مساحة ${BRAND.name}`,
    browse: "📸 تصفّح الملفات هنا في المحادثة",
    club: "🔒 الكتالوج الخاص",
    chats: "💬 محادثاتي",
    bonus: "✦ المستوى والمزايا",
    gift: "🎁 أهدِ الوصول",
    share: "📤 اعرضه لصديق في الدردشة",
    newsOn: "🔔 الملفات الجديدة: مفعّل",
    newsOff: "🔕 الملفات الجديدة: متوقف",
    more: "⋯ المزيد",
    changePersona: "⇄ تغيير المسار",
    check: "🛡 تحقّق أنه نحن",
    pay: "💳 مساعدة في الدفع",
    join: "أضف ملفًا",
    my: "ملفاتي",
    vanish: "🫥 المحادثة المختفية",
    recall: "↩ كنت ضيفكم من قبل",
    mirror: "🤖 أنشئ بوتك الخاص",
    quiet: "🔕 إشعارات صامتة",
    signs: "🔣 لغة بلا كلمات",
    back: "→ رجوع",
    unavailable: "هذا القسم غير متاح مؤقتًا. حاول لاحقًا.",
  },
} satisfies Record<Lang, Record<string, unknown>>;

export type GuestMenuState = {
  /** Active closed-catalogue grants; null when unknown (no DB). */
  access: AccessGrant[] | null;
  level: string | null;
  /** New-profile alerts on; null when unknown. */
  news: boolean | null;
  /** The guest's latest open request, for the status line. */
  openRequest?: { about: string; inProgress: boolean } | null;
};

const EMPTY: GuestMenuState = { access: null, level: null, news: null, openRequest: null };

/** Persistent button under the message field that opens the menu. */
export function guestMenuReplyKeyboard(lang: Lang): Keyboard {
  return new Keyboard().text(GUEST_MENU_BUTTON[lang]).resized().persistent(true);
}

export function guestPersonaText(lang: Lang, persona: GuestPersona): string {
  const t = T[lang];
  return persona === "client" ? t.persona : persona === "model" ? t.modelPath : t.agencyPath;
}

export function guestPersonaPickerText(lang: Lang): string {
  const t = T[lang];
  return [`<b>${BRAND.name}</b>`, "", t.pickerTitle, t.pickerHint].join("\n");
}

export function guestPersonaPickerKeyboard(lang: Lang): InlineKeyboard {
  const t = T[lang];
  return new InlineKeyboard()
    .text(t.clientPath, "gp:client")
    .row()
    .text(t.modelPath, "gp:model")
    .row()
    .text(t.agencyPath, "gp:agency")
    .row()
    .text(t.managerPath, "gp:manager");
}

export function guestMenuText(
  lang: Lang,
  s: GuestMenuState,
  persona: GuestPersona = "client",
): string {
  const t = T[lang];
  const lines = [`<b>${BRAND.name}</b> · ${t.title}`, ""];
  lines.push(guestPersonaText(lang, persona));
  if (persona === "client" && s.access) {
    const live = s.access.filter((g) => Date.parse(g.expiresAt) > Date.now());
    if (live.length) {
      const until = live.map((g) => Date.parse(g.expiresAt)).sort((a, b) => b - a)[0];
      const where = live.some((g) => g.scope === ALL_CITIES)
        ? t.all
        : live.map((g) => cityName(g.scope, lang)).join(", ");
      lines.push(t.accessOn(untilText(new Date(until), lang), where));
    } else {
      lines.push(t.accessOff);
    }
  }
  if (persona === "client") {
    // An open request named right in the menu: the guest can see it is not
    // lost without writing «ну что там?» to the concierge.
    if (s.openRequest) lines.push(t.openRequest(s.openRequest.about, s.openRequest.inProgress));
    if (s.level) lines.push(t.level(s.level));
    if (s.access || s.level || s.openRequest) lines.push("");
    lines.push(t.hint);
  } else {
    lines.push(persona === "model" ? t.modelHint : t.agencyHint);
  }
  return lines.join("\n");
}

export function guestMenuKeyboard(
  lang: Lang,
  webAppUrl: string,
  s: GuestMenuState,
  persona: GuestPersona = "client",
  /** No path chosen yet: a newcomer, shown the client menu at once. */
  undecided = false,
) {
  const t = T[lang];
  const app = webAppUrl.startsWith("https://") ? webAppUrl : "";
  const kb = new InlineKeyboard();
  if (persona === "client") {
    // The way into the app is coloured and says what opens: it used to be one
    // grey button among eight, and many guests never found the app.
    if (app) addPrimaryWebApp(kb, APP_BUTTON[lang], app);
    if (app && s.openRequest) kb.webApp(t.myRequests, `${app}/me`).row();
    kb.text(eveningButtonText(lang), "ev:start").row();
    kb.text(t.club, "gm:club").row();
    kb.text(t.browse, "gm:browse").row();
    // Opens a chat picker with @bot prefilled: the guest shares the catalogue
    // (carrying their own referral) into any chat without leaving Telegram.
    kb.switchInline(t.share, "").row();
    kb.text(t.vanish, "gm:vanish").row();
  } else {
    if (app) kb.webApp(t.openCabinet, `${app}/studio`).row();
    kb.text(t.my, "gm:my").text(t.join, "gm:join").row();
  }
  kb.text(t.chats, "gm:chats").text(t.more, "gm:more");
  if (undecided) kb.row().text(t.notClient, "gm:persona");
  return kb;
}

export function guestMoreText(lang: Lang, persona: GuestPersona = "client"): string {
  return [T[lang].moreTitle, guestPersonaText(lang, persona), "", T[lang].moreHint].join("\n");
}

export function guestMoreKeyboard(
  lang: Lang,
  persona: GuestPersona = "client",
  news: boolean | null = null,
) {
  const t = T[lang];
  const kb = new InlineKeyboard();
  if (persona === "client") {
    kb.text(t.bonus, "gm:bonus").text(t.gift, "gm:gift").row();
    kb.text(news ? t.newsOn : t.newsOff, "gm:news").row();
    kb.text(t.recall, "gm:recall").row();
    kb.text(t.mirror, "mir:new").row();
    kb.text(t.signs, "sg:open").row();
  }
  kb.text(t.check, "gm:check").text(t.pay, "gm:pay").row();
  kb.text(t.quiet, "gm:quiet").row();
  kb.text(t.changePersona, "gm:persona").row();
  kb.text(t.back, "gm:home");
  return kb;
}

async function stateOf(userId: number, lang: Lang): Promise<GuestMenuState> {
  if (!dbAvailable()) return EMPTY;
  const [access, level, news, openRequest] = await Promise.all([
    getAccess(userId).catch(() => null),
    loyaltyState(userId, lang)
      .then((s) => s.levelName)
      .catch(() => null),
    alertsOn(userId).catch(() => null),
    openRequestForTg(userId).catch(() => null),
  ]);
  return { access, level, news, openRequest };
}

/** Send the menu as a new message, or redraw it in place after a tap. */
export async function sendGuestMenu(ctx: Context, webAppUrl: string, edit = false): Promise<void> {
  if (!ctx.from) return;
  const lang = guestLocale(ctx.from.language_code);
  let persona: GuestPersona = "client";
  let undecided = false;
  if (dbAvailable()) {
    let stored: GuestPersona | null;
    try {
      stored = await getOnboardingPersona(ctx.from.id);
    } catch (error) {
      // A database hiccup must not trap a returning guest in onboarding. The
      // client menu is safe and remains useful while the database recovers.
      console.error("[guest-menu] onboarding read failed:", error);
      stored = "client";
    }
    if (!stored) {
      // Most newcomers are clients: they get the catalogue button at once,
      // not a "who are you" quiz standing between them and the app. Models
      // and agencies pick their path with one button under the menu.
      undecided = true;
      stored = "client";
    }
    persona = stored;
  }
  const s = persona === "client" ? await stateOf(ctx.from.id, lang) : EMPTY;
  const text = guestMenuText(lang, s, persona);
  const other = {
    parse_mode: "HTML" as const,
    reply_markup: guestMenuKeyboard(lang, webAppUrl, s, persona, undecided),
    link_preview_options: { is_disabled: true },
  };
  if (edit) {
    try {
      await ctx.editMessageText(text, other);
      return;
    } catch (e) {
      // "message is not modified" is fine; anything else: send it anew.
      if (String((e as Error).message).includes("not modified")) return;
    }
  }
  await ctx.reply(text, other);
}

/** Send or redraw the first-use path picker. */
export async function sendPersonaPicker(ctx: Context, edit = false): Promise<void> {
  const lang = guestLocale(ctx.from?.language_code);
  const other = {
    parse_mode: "HTML" as const,
    reply_markup: guestPersonaPickerKeyboard(lang),
  };
  if (edit) {
    try {
      await ctx.editMessageText(guestPersonaPickerText(lang), other);
      return;
    } catch (e) {
      if (String((e as Error).message).includes("not modified")) return;
    }
  }
  await ctx.reply(guestPersonaPickerText(lang), other);
}

export type GuestMenuOptions = {
  isAdmin: (id?: number) => boolean;
  webAppUrl: string;
};

const ACTIONS = ["browse", "club", "chats", "bonus", "gift", "news", "check", "pay", "join", "my"];

export function registerGuestMenu(bot: Bot, opts: GuestMenuOptions): void {
  const { webAppUrl } = opts;

  // Admins keep their own /menu (see menu.ts).
  bot.command("menu", async (ctx, next) => {
    if (opts.isAdmin(ctx.from?.id)) return next();
    await sendGuestMenu(ctx, webAppUrl);
  });
  // The reply-keyboard button in any language: before model chats and the
  // concierge relay, so it is never forwarded as a message.
  bot.hears(Object.values(GUEST_MENU_BUTTON), (ctx) => sendGuestMenu(ctx, webAppUrl));

  bot.command(["role", "persona"], async (ctx, next) => {
    if (opts.isAdmin(ctx.from?.id)) return next();
    await sendPersonaPicker(ctx);
  });

  bot.callbackQuery(/^gp:(client|model|agency|manager)$/, async (ctx) => {
    await ctx.answerCallbackQuery();
    const choice = ctx.match[1] as GuestPersona | "manager";
    const lang = guestLocale(ctx.from.language_code);
    if (choice === "manager") {
      await ctx.reply(T[lang].managerLocked);
      return;
    }
    try {
      await setOnboardingPersona(ctx.from.id, choice);
      await sendGuestMenu(ctx, webAppUrl, true);
    } catch (e) {
      console.error("[guest-menu] persona save failed:", e);
      recordBotError(e);
      await ctx.reply(T[lang].unavailable).catch(() => undefined);
    }
  });

  bot.callbackQuery("gm:home", async (ctx) => {
    await ctx.answerCallbackQuery();
    await sendGuestMenu(ctx, webAppUrl, true);
  });
  bot.callbackQuery("gm:more", async (ctx) => {
    await ctx.answerCallbackQuery();
    const lang = guestLocale(ctx.from.language_code);
    const persona = dbAvailable()
      ? ((await getOnboardingPersona(ctx.from.id).catch(() => null)) ?? "client")
      : "client";
    const state = persona === "client" ? await stateOf(ctx.from.id, lang) : EMPTY;
    await ctx
      .editMessageText(guestMoreText(lang, persona), {
        parse_mode: "HTML",
        reply_markup: guestMoreKeyboard(lang, persona, state.news),
      })
      .catch(() =>
        ctx.reply(guestMoreText(lang, persona), {
          parse_mode: "HTML",
          reply_markup: guestMoreKeyboard(lang, persona, state.news),
        }),
      );
  });
  bot.callbackQuery("gm:persona", async (ctx) => {
    await ctx.answerCallbackQuery();
    await sendPersonaPicker(ctx, true);
  });

  bot.callbackQuery(new RegExp(`^gm:(${ACTIONS.join("|")})$`), async (ctx) => {
    await ctx.answerCallbackQuery();
    const lang = guestLocale(ctx.from.language_code);
    try {
      switch (ctx.match[1]) {
        case "browse":
          return await sendBrowseCities(ctx, webAppUrl);
        case "club":
          return await sendClubOffer(ctx, webAppUrl);
        case "chats":
          if (!dbAvailable()) return void (await ctx.reply(T[lang].unavailable));
          return await sendChatList(ctx);
        case "bonus":
          return await sendBonus(ctx, webAppUrl);
        case "gift":
          return await sendGiftMenu(ctx);
        case "news":
          if (!dbAvailable()) return void (await ctx.reply(T[lang].unavailable));
          await toggleNews(ctx);
          // The menu's button shows the new state.
          return await sendGuestMenu(ctx, webAppUrl, true);
        case "check":
          return void (await ctx.reply(checkUsage(lang)));
        case "pay":
          return void (await ctx.reply(paysupportText(ctx.from.language_code), {
            parse_mode: "HTML",
          }));
        case "join":
          return await startJoin(ctx);
        case "my":
          if (!dbAvailable()) return void (await ctx.reply(T[lang].unavailable));
          return await sendMyListings(ctx);
      }
    } catch (e) {
      console.error("[guest-menu] action failed:", e);
      recordBotError(e);
      await ctx.reply(T[lang].unavailable).catch(() => undefined);
    }
  });
}
