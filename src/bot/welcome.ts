import { InlineKeyboard, type Api, type Bot } from "grammy";
import { dbAvailable, listPhotosFor, listPrivateProfiles, listProfiles } from "@/server/db";
import { escapeHtml as esc } from "@/server/inquiry";
import { cityName } from "@/lib/cities";
import { guestHoursNow } from "@/server/reminders";
import {
  TRIAL_DAYS,
  claimWelcomeTrial,
  stopWelcome,
  takeDueWelcome,
  welcomeStats,
  type WelcomeDue,
} from "@/server/welcome";
import { recordBotError } from "./status";

// Bot side of the welcome series (see src/server/welcome.ts).

type Lang = "ru" | "en";
const langOf = (locale: string | null): Lang => (!locale || locale.startsWith("ru") ? "ru" : "en");

const STOP = { ru: "Не присылать такие сообщения", en: "Don't send these messages" };

/** Up to three published profiles with photos: the guest's city first, top and featured first. */
async function picksFor(city: string) {
  const all = await listProfiles({ onlyPublished: true });
  const photos = await listPhotosFor(all.map((p) => p.id));
  const withPhoto = new Set(photos.map((p) => p.profile_id));
  const usable = all.filter((p) => withPhoto.has(p.id));
  const local = city ? usable.filter((p) => p.city_slug === city) : [];
  return (
    local.length >= 3 ? local : [...local, ...usable.filter((p) => !local.includes(p))]
  ).slice(0, 3);
}

export async function welcomeMessage(
  d: WelcomeDue,
  webAppUrl: string,
): Promise<{ text: string; kb: InlineKeyboard } | null> {
  const lang = langOf(d.locale);
  const ru = lang === "ru";
  const kb = new InlineKeyboard();
  const app = webAppUrl.startsWith("https://") ? webAppUrl : "";

  if (d.step === 1) {
    const picks = await picksFor(d.city);
    if (!picks.length || !app) return null;
    const lines = picks.map(
      (p) => `✦ <b>${esc(p.name)}</b>, ${p.age} · ${esc(cityName(p.city_slug, lang))}`,
    );
    for (const p of picks) kb.webApp(`✦ ${p.name}`, `${app}/profiles/${p.id}`).row();
    kb.webApp(ru ? "Весь каталог" : "Full catalogue", `${app}/profiles`).row();
    return {
      text: [
        ru ? "<b>Подобрали для вас</b>" : "<b>Picked for you</b>",
        "",
        ...lines,
        "",
        ru
          ? "Понравилась анкета? Нажмите «Узнать стоимость»: запрос бесплатный и ни к чему не обязывает."
          : "Like a profile? Tap “Ask for rates”: the request is free and commits you to nothing.",
      ].join("\n"),
      kb: kb.text(STOP[lang], "welcome:stop"),
    };
  }

  if (d.step === 2) {
    if (app) kb.webApp(ru ? "Выбрать анкету" : "Choose a profile", `${app}/profiles`).row();
    return {
      text: (ru
        ? [
            "<b>Как это работает</b>",
            "",
            "1. Выбираете анкету в приложении.",
            "2. Нажимаете «Узнать стоимость». Менеджер отвечает здесь, в Telegram, и согласует детали.",
            "3. Всё конфиденциально: ваши данные видят только менеджеры, а удалить их можно в любой момент командой /forget.",
            "",
            "Только 18+. Модели работают по собственному согласию.",
          ]
        : [
            "<b>How it works</b>",
            "",
            "1. Choose a profile in the app.",
            "2. Tap “Ask for rates”. A manager replies here in Telegram and arranges the details.",
            "3. Everything is confidential: only our managers see your data, and /forget deletes it at any time.",
            "",
            "Adults only (18+). Models work of their own free consent.",
          ]
      ).join("\n"),
      kb: kb.text(STOP[lang], "welcome:stop"),
    };
  }

  // Step 3: a trial of the closed catalogue, only if there is something to see.
  if (!(await listPrivateProfiles()).length) return null;
  return {
    text: (ru
      ? [
          `<b>🎁 ${TRIAL_DAYS * 24} часа в закрытом каталоге, бесплатно</b>`,
          "",
          "ТОП-модели, медийные личности и блогеры, которых нет в открытом каталоге. " +
            "Посмотрите их сами: доступ откроется одной кнопкой и закроется сам, ничего не спишется.",
        ]
      : [
          `<b>🎁 ${TRIAL_DAYS * 24} hours in the private catalogue, free</b>`,
          "",
          "Top models, public figures and bloggers who are not in the open catalogue. " +
            "See for yourself: one tap opens it, it closes on its own, nothing is charged.",
        ]
    ).join("\n"),
    kb: new InlineKeyboard()
      .text(ru ? "✓ Мне есть 18, открыть" : "✓ I am 18+, open it", "welcome:trial")
      .row()
      .text(STOP[lang], "welcome:stop"),
  };
}

let timer: ReturnType<typeof setInterval> | null = null;

/** Sweep every 15 minutes during the guests' daytime. */
export function startWelcomeSeries(api: Api, webAppUrl: string): void {
  if (timer || !dbAvailable()) return;
  const sweep = async () => {
    if (!guestHoursNow()) return;
    try {
      for (const d of await takeDueWelcome()) {
        try {
          const msg = await welcomeMessage(d, webAppUrl);
          if (!msg) continue;
          await api.sendMessage(d.userId, msg.text, {
            parse_mode: "HTML",
            link_preview_options: { is_disabled: true },
            reply_markup: msg.kb,
          });
        } catch (e) {
          console.warn("[welcome] not delivered:", (e as Error).message);
        }
      }
    } catch (e) {
      console.error("[welcome] sweep failed:", e);
    }
  };
  setTimeout(sweep, 90_000).unref?.();
  timer = setInterval(sweep, 15 * 60_000);
  timer.unref?.();
}

export function registerWelcome(
  bot: Bot,
  opts: { webAppUrl: string; isAdmin: (id?: number) => boolean },
): void {
  bot.command("welcome", async (ctx) => {
    if (!opts.isAdmin(ctx.from?.id) || !dbAvailable()) return;
    const s = await welcomeStats(30);
    await ctx.reply(
      [
        "<b>👋 Приветственная серия, 30 дней</b>",
        `Новых людей в боте: ${s.started}`,
        `Получили подборку: ${s.reached[0]} · «как это работает»: ${s.reached[1]} · пробный доступ: ${s.reached[2]}`,
        `Открыли пробный доступ: ${s.trials}`,
        `Потом оставили заявку: ${s.requested}`,
        "",
        "Выключить серию: /set welcome_series 0 · включить: /set welcome_series 1",
      ].join("\n"),
      { parse_mode: "HTML" },
    );
  });

  bot.callbackQuery("welcome:stop", async (ctx) => {
    await stopWelcome(ctx.from.id).catch((e) => recordBotError(e));
    const ru = langOf(ctx.from.language_code ?? null) === "ru";
    await ctx.answerCallbackQuery({
      text: ru ? "Больше не пришлём." : "We won't send these again.",
    });
    await ctx.editMessageReplyMarkup().catch(() => undefined);
  });

  bot.callbackQuery("welcome:trial", async (ctx) => {
    const ru = langOf(ctx.from.language_code ?? null) === "ru";
    try {
      const res = await claimWelcomeTrial(ctx.from.id);
      if (!res.ok) {
        return ctx.answerCallbackQuery({
          text:
            res.reason === "already"
              ? ru
                ? "Пробный доступ уже открыт."
                : "Your trial is already open."
              : ru
                ? "Пробный доступ только для новых гостей. Открыть доступ: /premium"
                : "The trial is for new guests only. Get access: /premium",
          show_alert: true,
        });
      }
      await ctx.answerCallbackQuery();
      await ctx.editMessageReplyMarkup().catch(() => undefined);
      const until = res.expiresAt.toLocaleString(ru ? "ru-RU" : "en-GB", {
        day: "2-digit",
        month: "2-digit",
        hour: "2-digit",
        minute: "2-digit",
        timeZone: "Europe/Moscow",
      });
      await ctx.reply(
        ru
          ? `✦ Закрытый каталог открыт до <b>${until}</b> (МСК). Всё строго конфиденциально.`
          : `✦ The private catalogue is open until <b>${until}</b> (Moscow time). Fully confidential.`,
        {
          parse_mode: "HTML",
          reply_markup: opts.webAppUrl.startsWith("https://")
            ? new InlineKeyboard().webApp(
                ru ? "Открыть закрытый каталог" : "Open the private catalogue",
                `${opts.webAppUrl}/premium`,
              )
            : undefined,
        },
      );
    } catch (e) {
      console.error("[welcome] trial failed:", e);
      recordBotError(e);
      await ctx
        .answerCallbackQuery({
          text: ru ? "Не получилось, попробуйте позже." : "Please try later.",
        })
        .catch(() => undefined);
    }
  });
}
