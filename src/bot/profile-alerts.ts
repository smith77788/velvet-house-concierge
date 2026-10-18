import { InlineKeyboard, type Api, type Bot, type Context } from "grammy";
import { dbAvailable } from "@/server/db";
import { escapeHtml as esc, guestLocale } from "@/server/inquiry";
import { cityName } from "@/lib/cities";
import { guestHoursNow } from "@/server/reminders";
import { recordBotError } from "./status";
import {
  GAP_DAYS,
  alertsOn,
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
    all: "Весь каталог",
    unsubscribe: "Отписаться",
    on: (city: string) =>
      `🔔 Готово. Когда появятся новые анкеты${city ? ` в городе ${cityName(city, "ru")}` : ""}, пришлём их сюда, не чаще раза в ${GAP_DAYS} дня. Отписаться: /news`,
    off: "Больше не будем присылать новые анкеты. Включить снова: /news",
    failed: "Не получилось, попробуйте позже.",
    unavailable: "Уведомления о новых анкетах сейчас недоступны. Попробуйте позже.",
    subscribed: "Подписка включена",
    later: "Попробуйте позже.",
    unsubscribed: "Больше не пришлём. Включить: /news",
  },
  en: {
    title: "New profiles",
    all: "Full catalogue",
    unsubscribe: "Unsubscribe",
    on: (city: string) =>
      `🔔 Done. When new profiles appear${city ? ` in ${cityName(city, "en")}` : ""}, we'll send them here, at most once every ${GAP_DAYS} days. Unsubscribe: /news`,
    off: "No more new-profile alerts. Turn them back on: /news",
    failed: "That didn't work, please try later.",
    unavailable: "New-profile alerts are unavailable right now. Please try later.",
    subscribed: "Subscribed",
    later: "Please try later.",
    unsubscribed: "Unsubscribed. Turn back on: /news",
  },
  ar: {
    title: "ملفات جديدة",
    all: "الكتالوج كاملًا",
    unsubscribe: "إلغاء الاشتراك",
    on: (city: string) =>
      `🔔 تم. عندما تظهر ملفات جديدة${city ? ` في ${cityName(city, "ar")}` : ""} سنرسلها إليك هنا، مرة كل ${GAP_DAYS} أيام على الأكثر. لإلغاء الاشتراك: /news`,
    off: "لن نرسل الملفات الجديدة بعد الآن. لتفعيلها مجددًا: /news",
    failed: "لم ينجح ذلك، حاول لاحقًا.",
    unavailable: "تنبيهات الملفات الجديدة غير متاحة الآن. حاول لاحقًا.",
    subscribed: "تم الاشتراك",
    later: "حاول لاحقًا.",
    unsubscribed: "لن نرسل بعد الآن. للتفعيل: /news",
  },
};

export const ALERTS_ON = "alerts:on";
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
    text: [
      `<b>${t.title}${where}</b>`,
      "",
      ...d.profiles.map(
        (p) => `✦ <b>${esc(p.name)}</b>, ${p.age} · ${esc(cityName(p.city_slug, lang))}`,
      ),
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
        await api
          .sendMessage(d.userId, msg.text, {
            parse_mode: "HTML",
            link_preview_options: { is_disabled: true },
            reply_markup: msg.kb,
          })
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
      await ctx.reply(t.on(city));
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
      await ctx.reply(t.on(city));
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
