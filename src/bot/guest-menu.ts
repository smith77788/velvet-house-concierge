import { InlineKeyboard, Keyboard, type Bot, type Context } from "grammy";
import { BRAND } from "@/lib/site";
import { cityName } from "@/lib/cities";
import { dbAvailable } from "@/server/db";
import { ALL_CITIES, formatDate, getAccess, type AccessGrant } from "@/server/club";
import { guestLocale } from "@/server/inquiry";
import { loyaltyState } from "@/server/loyalty";
import { alertsOn } from "@/server/profile-alerts";
import { paysupportText, sendClubOffer } from "./club";
import { sendGiftMenu } from "./gifts";
import { sendBrowseCities } from "./browse";
import { sendChatList } from "./model-chat";
import { sendBonus } from "./loyalty";
import { startJoin, sendMyListings } from "./listings";
import { toggleNews } from "./profile-alerts";
import { checkUsage } from "./verify";
import { recordBotError } from "./status";

// The guest's menu in the bot: everything the commands do, reachable by
// tapping. A persistent "☰ Menu" button under the message field opens it from
// anywhere in the chat; the menu itself is one message edited in place
// (home ⇄ more), and each section answers with its usual message.
//
// Callback data: "gm:<screen|action>".

type Lang = "ru" | "en" | "ar";

/** The reply-keyboard button that opens the menu, per language. */
export const GUEST_MENU_BUTTON: Record<Lang, string> = {
  ru: "☰ Меню",
  en: "☰ Menu",
  ar: "☰ القائمة",
};

const T = {
  ru: {
    title: "меню",
    accessOn: (until: string, where: string) =>
      `🔒 Закрытый каталог: открыт до <b>${until}</b> · ${where}`,
    accessOff: "🔒 Закрытый каталог: не подключён",
    all: "все города",
    level: (name: string) => `✦ Ваш статус: <b>${name}</b>`,
    hint: "Выберите раздел. Вопрос консьержу можно просто написать сюда сообщением.",
    moreTitle: "<b>Ещё</b>",
    moreHint:
      "Проверка подлинности аккаунтов и реквизитов, помощь с оплатой, ваши данные. " +
      "Моделям и агентствам: разместить анкету и управлять своими.",
    open: `✦ Открыть ${BRAND.name}`,
    manage: "📋 Мои анкеты и проверка",
    catalogue: "Каталог",
    match: "✦ Подбор по городу и дате",
    browse: "📸 Листать анкеты здесь, в чате",
    club: "🔒 Закрытый каталог",
    chats: "💬 Мои чаты",
    bonus: "✦ Статус и бонусы",
    gift: "🎁 Подарить доступ",
    newsOn: "🔔 Новые анкеты: вкл",
    newsOff: "🔕 Новые анкеты: выкл",
    me: "👤 Мой профиль",
    more: "⋯ Ещё",
    check: "🛡 Проверить, что это мы",
    pay: "💳 Помощь с оплатой",
    join: "Разместить анкету",
    my: "Мои анкеты",
    forget: "🗑 Удалить мои данные",
    back: "← Назад",
    unavailable: "Раздел временно недоступен. Попробуйте позже.",
  },
  en: {
    title: "menu",
    accessOn: (until: string, where: string) =>
      `🔒 Private catalogue: open until <b>${until}</b> · ${where}`,
    accessOff: "🔒 Private catalogue: not active",
    all: "all cities",
    level: (name: string) => `✦ Your status: <b>${name}</b>`,
    hint: "Choose a section. To ask the concierge anything, just write here.",
    moreTitle: "<b>More</b>",
    moreHint:
      "Verify accounts and payment details, payment support, your data. " +
      "Models and agencies: submit a profile and manage yours.",
    open: `✦ Open ${BRAND.name}`,
    manage: "📋 My profiles & verification",
    catalogue: "Catalogue",
    match: "✦ Match by city and date",
    browse: "📸 Browse profiles right here",
    club: "🔒 Private catalogue",
    chats: "💬 My chats",
    bonus: "✦ Status & perks",
    gift: "🎁 Gift access",
    newsOn: "🔔 New profiles: on",
    newsOff: "🔕 New profiles: off",
    me: "👤 My profile",
    more: "⋯ More",
    check: "🛡 Verify it's us",
    pay: "💳 Payment support",
    join: "Submit a profile",
    my: "My profiles",
    forget: "🗑 Delete my data",
    back: "← Back",
    unavailable: "This section is temporarily unavailable. Please try later.",
  },
  ar: {
    title: "القائمة",
    accessOn: (until: string, where: string) =>
      `🔒 الكتالوج الخاص: مفتوح حتى <b>${until}</b> · ${where}`,
    accessOff: "🔒 الكتالوج الخاص: غير مفعّل",
    all: "كل المدن",
    level: (name: string) => `✦ مستواك: <b>${name}</b>`,
    hint: "اختر قسمًا. ولسؤال الكونسيرج اكتب هنا رسالة عادية.",
    moreTitle: "<b>المزيد</b>",
    moreHint:
      "التحقق من الحسابات وبيانات الدفع، المساعدة في الدفع، بياناتك. " +
      "للعارضات والوكالات: أضف ملفًا وأدِر ملفاتك.",
    open: `✦ افتح ${BRAND.name}`,
    manage: "📋 ملفاتي والتحقق",
    catalogue: "الكتالوج",
    match: "✦ اختيار حسب المدينة والتاريخ",
    browse: "📸 تصفّح الملفات هنا في المحادثة",
    club: "🔒 الكتالوج الخاص",
    chats: "💬 محادثاتي",
    bonus: "✦ المستوى والمزايا",
    gift: "🎁 أهدِ الوصول",
    newsOn: "🔔 الملفات الجديدة: مفعّل",
    newsOff: "🔕 الملفات الجديدة: متوقف",
    me: "👤 ملفي",
    more: "⋯ المزيد",
    check: "🛡 تحقّق أنه نحن",
    pay: "💳 مساعدة في الدفع",
    join: "أضف ملفًا",
    my: "ملفاتي",
    forget: "🗑 احذف بياناتي",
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
};

const EMPTY: GuestMenuState = { access: null, level: null, news: null };

/** Persistent button under the message field that opens the menu. */
export function guestMenuReplyKeyboard(lang: Lang): Keyboard {
  return new Keyboard().text(GUEST_MENU_BUTTON[lang]).resized().persistent(true);
}

export function guestMenuText(lang: Lang, s: GuestMenuState): string {
  const t = T[lang];
  const lines = [`<b>${BRAND.name}</b> · ${t.title}`, ""];
  if (s.access) {
    const live = s.access.filter((g) => Date.parse(g.expiresAt) > Date.now());
    if (live.length) {
      const until = live.map((g) => Date.parse(g.expiresAt)).sort((a, b) => b - a)[0];
      const where = live.some((g) => g.scope === ALL_CITIES)
        ? t.all
        : live.map((g) => cityName(g.scope, lang)).join(", ");
      lines.push(t.accessOn(formatDate(new Date(until)), where));
    } else {
      lines.push(t.accessOff);
    }
  }
  if (s.level) lines.push(t.level(s.level));
  if (s.access || s.level) lines.push("");
  lines.push(t.hint);
  return lines.join("\n");
}

export function guestMenuKeyboard(lang: Lang, webAppUrl: string, s: GuestMenuState) {
  const t = T[lang];
  const app = webAppUrl.startsWith("https://") ? webAppUrl : "";
  const kb = new InlineKeyboard();
  if (app) {
    kb.webApp(t.open, app).row();
    kb.webApp(t.catalogue, `${app}/profiles`).row();
    kb.webApp(t.match, `${app}/match`).row();
    kb.webApp(t.manage, `${app}/studio`).row();
  }
  kb.text(t.club, "gm:club").row();
  kb.text(t.browse, "gm:browse").row();
  kb.text(t.chats, "gm:chats").text(t.bonus, "gm:bonus").row();
  kb.text(t.gift, "gm:gift")
    .text(s.news ? t.newsOn : t.newsOff, "gm:news")
    .row();
  if (app) kb.webApp(t.me, `${app}/me`);
  kb.text(t.more, "gm:more");
  return kb;
}

export function guestMoreText(lang: Lang): string {
  return [T[lang].moreTitle, "", T[lang].moreHint].join("\n");
}

export function guestMoreKeyboard(lang: Lang) {
  const t = T[lang];
  return new InlineKeyboard()
    .text(t.check, "gm:check")
    .row()
    .text(t.pay, "gm:pay")
    .row()
    .text(t.join, "gm:join")
    .text(t.my, "gm:my")
    .row()
    .text(t.forget, "gm:forget")
    .row()
    .text(t.back, "gm:home");
}

async function stateOf(userId: number, lang: Lang): Promise<GuestMenuState> {
  if (!dbAvailable()) return EMPTY;
  const [access, level, news] = await Promise.all([
    getAccess(userId).catch(() => null),
    loyaltyState(userId, lang === "ru" ? "ru" : "en")
      .then((s) => s.levelName)
      .catch(() => null),
    alertsOn(userId).catch(() => null),
  ]);
  return { access, level, news };
}

/** Send the menu as a new message, or redraw it in place after a tap. */
export async function sendGuestMenu(ctx: Context, webAppUrl: string, edit = false): Promise<void> {
  if (!ctx.from) return;
  const lang = guestLocale(ctx.from.language_code);
  const s = await stateOf(ctx.from.id, lang);
  const text = guestMenuText(lang, s);
  const other = {
    parse_mode: "HTML" as const,
    reply_markup: guestMenuKeyboard(lang, webAppUrl, s),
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

export type GuestMenuOptions = {
  isAdmin: (id?: number) => boolean;
  webAppUrl: string;
  /** The "delete my data?" confirmation (/forget). */
  askForget: (ctx: Context) => Promise<void>;
};

const ACTIONS = [
  "browse",
  "club",
  "chats",
  "bonus",
  "gift",
  "news",
  "check",
  "pay",
  "join",
  "my",
  "forget",
];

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

  bot.callbackQuery("gm:home", async (ctx) => {
    await ctx.answerCallbackQuery();
    await sendGuestMenu(ctx, webAppUrl, true);
  });
  bot.callbackQuery("gm:more", async (ctx) => {
    await ctx.answerCallbackQuery();
    const lang = guestLocale(ctx.from.language_code);
    await ctx
      .editMessageText(guestMoreText(lang), {
        parse_mode: "HTML",
        reply_markup: guestMoreKeyboard(lang),
      })
      .catch(() =>
        ctx.reply(guestMoreText(lang), {
          parse_mode: "HTML",
          reply_markup: guestMoreKeyboard(lang),
        }),
      );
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
        case "forget":
          return await opts.askForget(ctx);
      }
    } catch (e) {
      console.error("[guest-menu] action failed:", e);
      recordBotError(e);
      await ctx.reply(T[lang].unavailable).catch(() => undefined);
    }
  });
}
