import { InlineKeyboard, type Api, type Bot, type Context } from "grammy";
import { dbAvailable } from "@/server/db";
import { escapeHtml as esc, guestLocale } from "@/server/inquiry";
import { CITIES, cityName, getCity } from "@/lib/cities";
import { guestHoursNow } from "@/server/reminders";
import { recordBotError } from "./status";
import {
  GAP_DAYS,
  alertsOn,
  setAlertCity,
  stopAlerts,
  subscribeAlerts,
  takeDueAlerts,
  type DueAlert,
} from "@/server/profile-alerts";

// Bot side of "new profiles" alerts (see src/server/profile-alerts.ts).

type Lang = "ru" | "en" | "ar";
const langOf = (locale: string | null | undefined): Lang => guestLocale(locale);

const T = {
  ru: {
    title: "Новые анкеты",
    seal: "✉️ Запечатанное письмо",
    sealHint: "Коснитесь текста, чтобы сломать печать.",
    all: "Весь каталог",
    unsubscribe: "Отписаться",
    on: (city: string) =>
      `🔔 Готово. Когда появятся новые анкеты ${city ? (getCity(city)?.ruIn ?? `в городе ${cityName(city, "ru")}`) : "в любом городе"}, пришлём их сюда, не чаще раза в ${GAP_DAYS} дня. Отписаться: /news`,
    pickCity: "🏙 Выбрать город",
    pickTitle: "В каком городе присылать новые анкеты?",
    allCities: "Все города",
    off: "Больше не будем присылать новые анкеты. Включить снова: /news",
    failed: "Не получилось, попробуйте позже.",
    unavailable: "Уведомления о новых анкетах сейчас недоступны. Попробуйте позже.",
    subscribed: "Подписка включена",
    later: "Попробуйте позже.",
    unsubscribed: "Больше не пришлём. Включить: /news",
  },
  en: {
    title: "New profiles",
    seal: "✉️ A sealed letter",
    sealHint: "Touch the text to break the seal.",
    all: "Full catalogue",
    unsubscribe: "Unsubscribe",
    on: (city: string) =>
      `🔔 Done. When new profiles appear ${city ? `in ${cityName(city, "en")}` : "in any city"}, we'll send them here, at most once every ${GAP_DAYS} days. Unsubscribe: /news`,
    pickCity: "🏙 Choose a city",
    pickTitle: "Which city should we send new profiles from?",
    allCities: "All cities",
    off: "No more new-profile alerts. Turn them back on: /news",
    failed: "That didn't work, please try later.",
    unavailable: "New-profile alerts are unavailable right now. Please try later.",
    subscribed: "Subscribed",
    later: "Please try later.",
    unsubscribed: "Unsubscribed. Turn back on: /news",
  },
  ar: {
    title: "ملفات جديدة",
    seal: "✉️ رسالة مختومة",
    sealHint: "المس النص لكسر الختم.",
    all: "الكتالوج كاملًا",
    unsubscribe: "إلغاء الاشتراك",
    on: (city: string) =>
      `🔔 تم. عندما تظهر ملفات جديدة ${city ? `في ${cityName(city, "ar")}` : "في أي مدينة"} سنرسلها إليك هنا، مرة كل ${GAP_DAYS} أيام على الأكثر. لإلغاء الاشتراك: /news`,
    pickCity: "🏙 اختر مدينة",
    pickTitle: "من أي مدينة نرسل لك الملفات الجديدة؟",
    allCities: "كل المدن",
    off: "لن نرسل الملفات الجديدة بعد الآن. لتفعيلها مجددًا: /news",
    failed: "لم ينجح ذلك، حاول لاحقًا.",
    unavailable: "تنبيهات الملفات الجديدة غير متاحة الآن. حاول لاحقًا.",
    subscribed: "تم الاشتراك",
    later: "حاول لاحقًا.",
    unsubscribed: "لن نرسل بعد الآن. للتفعيل: /news",
  },
};

export const ALERTS_ON = "alerts:on";

/** Telegram's 🎉 message effect for private chats (Bot API 7.4). */
export const SEAL_EFFECT_ID = "5046509860389126442";
export const ALERTS_OFF = "alerts:off";

export const alertButtonText = (lang: Lang | "ar") =>
  lang === "ru"
    ? "🔔 Сообщать о новых анкетах"
    : lang === "ar"
      ? "🔔 أخبروني بالملفات الجديدة"
      : "🔔 Tell me about new profiles";

export function alertMessage(
  d: DueAlert,
  webAppUrl: string,
): { text: string; kb: InlineKeyboard } | null {
  const app = webAppUrl.startsWith("https://") ? webAppUrl : "";
  if (!app || !d.profiles.length) return null;
  const lang = langOf(d.locale);
  const t = T[lang];
  const kb = new InlineKeyboard();
  for (const p of d.profiles) kb.webApp(`✦ ${p.name}`, `${app}/profiles/${p.id}`).row();
  kb.webApp(t.all, `${app}/profiles`).row();
  kb.text(t.unsubscribe, ALERTS_OFF);
  const where = d.city ? ` · ${esc(cityName(d.city, lang))}` : "";
  return {
    // A sealed letter: the names stay under Telegram's spoiler until the
    // guest touches them, so a glance at the screen reveals nothing.
    text: [
      `<b>${t.seal} · ${t.title}${where}</b>`,
      "",
      "<tg-spoiler>" +
        d.profiles
          .map((p) => `✦ <b>${esc(p.name)}</b>, ${p.age} · ${esc(cityName(p.city_slug, lang))}`)
          .join("\n") +
        "</tg-spoiler>",
      "",
      `<i>${t.sealHint}</i>`,
    ].join("\n"),
    kb,
  };
}

let timer: ReturnType<typeof setInterval> | null = null;

/** Sweep every 30 minutes during the guests' daytime. */
export function startProfileAlerts(api: Api, webAppUrl: string): void {
  if (timer || !dbAvailable()) return;
  const sweep = async () => {
    if (!guestHoursNow()) return;
    try {
      for (const d of await takeDueAlerts()) {
        const msg = alertMessage(d, webAppUrl);
        if (!msg) continue;
        const other = {
          parse_mode: "HTML" as const,
          link_preview_options: { is_disabled: true },
          reply_markup: msg.kb,
        };
        // The letter arrives with Telegram's message effect; a client or bot
        // that refuses the effect still gets the letter without it.
        await api
          .sendMessage(d.userId, msg.text, { ...other, message_effect_id: SEAL_EFFECT_ID })
          .catch((e: { error_code?: number }) =>
            e?.error_code === 400 ? api.sendMessage(d.userId, msg.text, other) : Promise.reject(e),
          )
          .catch((e) => console.warn("[alerts] not delivered:", (e as Error).message));
      }
    } catch (e) {
      console.error("[alerts] sweep failed:", e);
    }
  };
  setTimeout(sweep, 120_000).unref?.();
  timer = setInterval(sweep, 30 * 60_000);
  timer.unref?.();
}

const ALERTS_CITY = "alerts:city";

/** Under the "on" note: the guest can change the city we guessed. */
const onKeyboard = (t: (typeof T)[Lang]) => new InlineKeyboard().text(t.pickCity, ALERTS_CITY);

/** Every city of the catalogue, two per row, then "all cities". */
export function alertCityKeyboard(lang: Lang): InlineKeyboard {
  const kb = new InlineKeyboard();
  CITIES.forEach((c, n) => {
    kb.text(cityName(c.slug, lang), `alerts:c:${c.slug}`);
    if (n % 2 === 1) kb.row();
  });
  if (CITIES.length % 2 === 1) kb.row();
  return kb.text(T[lang].allCities, "alerts:c:all");
}

/** Turn new-profile alerts on or off (/news, the guest menu). */
export async function toggleNews(ctx: Context): Promise<void> {
  if (!ctx.from) return;
  const t = T[langOf(ctx.from.language_code)];
  if (!dbAvailable()) return void (await ctx.reply(t.unavailable));
  try {
    if (await alertsOn(ctx.from.id)) {
      await stopAlerts(ctx.from.id);
      await ctx.reply(t.off);
    } else {
      const { city } = await subscribeAlerts(ctx.from.id);
      await ctx.reply(t.on(city), { reply_markup: onKeyboard(t) });
    }
  } catch (e) {
    recordBotError(e);
    await ctx.reply(t.failed);
  }
}

export function registerProfileAlerts(bot: Bot): void {
  // /news toggles the alerts.
  bot.command("news", (ctx) => toggleNews(ctx));

  bot.callbackQuery(ALERTS_ON, async (ctx) => {
    const t = T[langOf(ctx.from.language_code)];
    try {
      const { city } = await subscribeAlerts(ctx.from.id);
      await ctx.answerCallbackQuery({ text: t.subscribed });
      await ctx.reply(t.on(city), { reply_markup: onKeyboard(t) });
    } catch (e) {
      recordBotError(e);
      await ctx.answerCallbackQuery({ text: t.later }).catch(() => undefined);
    }
  });

  bot.callbackQuery(ALERTS_CITY, async (ctx) => {
    const lang = langOf(ctx.from.language_code);
    await ctx.answerCallbackQuery();
    await ctx.reply(T[lang].pickTitle, { reply_markup: alertCityKeyboard(lang) });
  });

  bot.callbackQuery(/^alerts:c:([a-z][a-z-]{0,40})$/, async (ctx) => {
    const t = T[langOf(ctx.from.language_code)];
    const slug = ctx.match[1];
    const city = slug === "all" || !getCity(slug) ? "" : slug;
    try {
      await setAlertCity(ctx.from.id, city);
      await ctx.answerCallbackQuery({ text: t.subscribed });
      await ctx
        .editMessageText(t.on(city), { reply_markup: onKeyboard(t) })
        .catch(() => ctx.reply(t.on(city), { reply_markup: onKeyboard(t) }));
    } catch (e) {
      recordBotError(e);
      await ctx.answerCallbackQuery({ text: t.later }).catch(() => undefined);
    }
  });

  bot.callbackQuery(ALERTS_OFF, async (ctx) => {
    const t = T[langOf(ctx.from.language_code)];
    await stopAlerts(ctx.from.id).catch((e) => recordBotError(e));
    await ctx.answerCallbackQuery({ text: t.unsubscribed });
    await ctx.editMessageReplyMarkup().catch(() => undefined);
  });
}
