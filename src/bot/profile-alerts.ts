import { InlineKeyboard, type Api, type Bot, type Context } from "grammy";
import { dbAvailable } from "@/server/db";
import { escapeHtml as esc } from "@/server/inquiry";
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

type Lang = "ru" | "en";
const langOf = (locale: string | null | undefined): Lang =>
  !locale || locale.startsWith("ru") ? "ru" : "en";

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
  const ru = lang === "ru";
  const kb = new InlineKeyboard();
  for (const p of d.profiles) kb.webApp(`✦ ${p.name}`, `${app}/profiles/${p.id}`).row();
  kb.webApp(ru ? "Весь каталог" : "Full catalogue", `${app}/profiles`).row();
  kb.text(ru ? "Отписаться" : "Unsubscribe", ALERTS_OFF);
  const where = d.city ? ` · ${esc(cityName(d.city, lang))}` : "";
  return {
    text: [
      ru ? `<b>Новые анкеты${where}</b>` : `<b>New profiles${where}</b>`,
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

const onText = (ru: boolean, city: string) =>
  ru
    ? `🔔 Готово. Когда появятся новые анкеты${city ? ` в городе ${cityName(city, "ru")}` : ""}, пришлём их сюда, не чаще раза в ${GAP_DAYS} дня. Отписаться: /news`
    : `🔔 Done. When new profiles appear${city ? ` in ${cityName(city, "en")}` : ""}, we'll send them here, at most once every ${GAP_DAYS} days. Unsubscribe: /news`;

/** Turn new-profile alerts on or off (/news, the guest menu). */
export async function toggleNews(ctx: Context): Promise<void> {
  if (!ctx.from || !dbAvailable()) return;
  const ru = langOf(ctx.from.language_code) === "ru";
  try {
    if (await alertsOn(ctx.from.id)) {
      await stopAlerts(ctx.from.id);
      await ctx.reply(
        ru
          ? "Больше не будем присылать новые анкеты. Включить снова: /news"
          : "No more new-profile alerts. Turn them back on: /news",
      );
    } else {
      const { city } = await subscribeAlerts(ctx.from.id);
      await ctx.reply(onText(ru, city));
    }
  } catch (e) {
    recordBotError(e);
    await ctx.reply(ru ? "Не получилось, попробуйте позже." : "Please try later.");
  }
}

export function registerProfileAlerts(bot: Bot): void {
  // /news toggles the alerts.
  bot.command("news", (ctx) => toggleNews(ctx));

  bot.callbackQuery(ALERTS_ON, async (ctx) => {
    const ru = langOf(ctx.from.language_code) === "ru";
    try {
      const { city } = await subscribeAlerts(ctx.from.id);
      await ctx.answerCallbackQuery({ text: ru ? "Подписка включена" : "Subscribed" });
      await ctx.reply(onText(ru, city));
    } catch (e) {
      recordBotError(e);
      await ctx
        .answerCallbackQuery({ text: ru ? "Попробуйте позже." : "Please try later." })
        .catch(() => undefined);
    }
  });

  bot.callbackQuery(ALERTS_OFF, async (ctx) => {
    const ru = langOf(ctx.from.language_code) === "ru";
    await stopAlerts(ctx.from.id).catch((e) => recordBotError(e));
    await ctx.answerCallbackQuery({
      text: ru ? "Больше не пришлём. Включить: /news" : "Unsubscribed. Turn back on: /news",
    });
    await ctx.editMessageReplyMarkup().catch(() => undefined);
  });
}
