import { GrammyError, InlineKeyboard, type Api, type Bot } from "grammy";
import { dbAvailable, listPhotosFor, listPrivateProfiles, listProfiles } from "@/server/db";
import { escapeHtml as esc } from "@/server/inquiry";
import { cityName } from "@/lib/cities";
import { guestHoursNow } from "@/server/reminders";
import {
  releaseWelcomeStep,
  stopWelcome,
  takeDueWelcome,
  welcomeStats,
  type WelcomeDue,
} from "@/server/welcome";
import { isUnreachableError } from "./delivery-status";
import { isNewToClub } from "@/server/gifts";
import { recordBotError } from "./status";
import { ALERTS_ON, alertButtonText } from "./profile-alerts";
import { alertStats } from "@/server/profile-alerts";
import { winbackStats } from "@/server/winback";

// Bot side of the welcome series (see src/server/welcome.ts).

type Lang = "ru" | "en" | "ar";
export const langOf = (locale: string | null): Lang =>
  !locale || locale.startsWith("ru") ? "ru" : locale.startsWith("ar") ? "ar" : "en";

const STOP = {
  ru: "Не присылать такие сообщения",
  en: "Don't send these messages",
  ar: "لا ترسلوا مثل هذه الرسائل",
};

/** Short button and line texts of the series, per language. */
const W = {
  catalogue: { ru: "Весь каталог", en: "Full catalogue", ar: "الكتالوج كاملًا" },
  picked: { ru: "<b>Подобрали для вас</b>", en: "<b>Picked for you</b>", ar: "<b>اخترنا لك</b>" },
  likeIt: {
    ru: "Понравилась анкета? Нажмите «Узнать стоимость»: запрос бесплатный и ни к чему не обязывает.",
    en: "Like a profile? Tap “Ask for rates”: the request is free and commits you to nothing.",
    ar: "أعجبك ملف؟ اضغط «الاستفسار عن الأسعار»: الطلب مجاني ولا يُلزمك بشيء.",
  },
  choose: { ru: "Выбрать анкету", en: "Choose a profile", ar: "اختر ملفًا" },
  access: { ru: "Открыть доступ", en: "Get access", ar: "احصل على الوصول" },
  stopped: { ru: "Больше не пришлём.", en: "We won't send these again.", ar: "لن نرسلها مجددًا." },
};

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
  const kb = new InlineKeyboard();
  const app = webAppUrl.startsWith("https://") ? webAppUrl : "";

  if (d.step === 1) {
    if (!app) return null;
    const picks = await picksFor(d.city);
    // No profiles with photos to pick from: still greet and open the catalogue,
    // instead of silently skipping the first message.
    if (!picks.length) {
      kb.webApp(W.catalogue[lang], `${app}/profiles`).row();
      return {
        text: W.likeIt[lang],
        kb: kb.text(alertButtonText(lang), ALERTS_ON).row().text(STOP[lang], "welcome:stop"),
      };
    }
    const lines = picks.map(
      (p) => `✦ <b>${esc(p.name)}</b>, ${p.age} · ${esc(cityName(p.city_slug, lang))}`,
    );
    for (const p of picks) kb.webApp(`✦ ${p.name}`, `${app}/profiles/${p.id}`).row();
    kb.webApp(W.catalogue[lang], `${app}/profiles`).row();
    return {
      text: [W.picked[lang], "", ...lines, "", W.likeIt[lang]].join("\n"),
      kb: kb.text(alertButtonText(lang), ALERTS_ON).row().text(STOP[lang], "welcome:stop"),
    };
  }

  if (d.step === 2) {
    if (app) kb.webApp(W.choose[lang], `${app}/profiles`).row();
    return {
      text: {
        ru: [
          "<b>Как это работает</b>",
          "",
          "1. Выбираете анкету в приложении.",
          "2. Нажимаете «Узнать стоимость». Менеджер отвечает здесь, в Telegram, и согласует детали.",
          "3. Всё конфиденциально: ваши данные видят только менеджеры, а чтобы бот больше не писал, его достаточно заблокировать.",
          "",
          "Только 18+. Модели работают по собственному согласию.",
        ],
        en: [
          "<b>How it works</b>",
          "",
          "1. Choose a profile in the app.",
          "2. Tap “Ask for rates”. A manager replies here in Telegram and arranges the details.",
          "3. Everything is confidential: only our managers see your data, and blocking the bot stops all messages.",
          "",
          "Adults only (18+). Models work of their own free consent.",
        ],
        ar: [
          "<b>كيف تعمل الخدمة</b>",
          "",
          "1. تختار ملفًا في التطبيق.",
          "2. تضغط «الاستفسار عن الأسعار». يرد المدير هنا في Telegram ويتفق معك على التفاصيل.",
          "3. كل شيء سري: لا يرى بياناتك إلا مديرونا، ويكفي حظر البوت لإيقاف كل الرسائل.",
          "",
          "للبالغين فقط (‎18+‎). تعمل العارضات بموافقتهن الحرة.",
        ],
      }[lang].join("\n"),
      kb: kb.text(STOP[lang], "welcome:stop"),
    };
  }

  // Step 3: what the closed catalogue holds, and the way in. Paid only.
  // Not to someone who already has (or had) access.
  if (!(await isNewToClub(d.userId))) return null;
  const closed = (await listPrivateProfiles()).length;
  if (!closed || !app) return null;
  kb.webApp(W.access[lang], `${app}/premium`).row();
  return {
    text: {
      ru: [
        "<b>Закрытый каталог</b>",
        "",
        `Ещё ${closed} анкет, которых нет в открытом каталоге: ТОП-модели, медийные личности и блогеры. ` +
          "Их видят только гости с доступом, поэтому вы не встретите их на других сайтах.",
        "",
        "Доступ оформляется за минуту, удобным способом оплаты. Всё конфиденциально.",
      ],
      en: [
        "<b>The private catalogue</b>",
        "",
        `${closed} more profiles that are not in the open catalogue: top models, public figures and bloggers. ` +
          "Only guests with access see them, so you won't find them elsewhere.",
        "",
        "Access takes a minute, with the payment method you prefer. Fully confidential.",
      ],
      ar: [
        "<b>الكتالوج الخاص</b>",
        "",
        `${closed} ملفًا إضافيًا غير موجود في الكتالوج المفتوح: عارضات بارزات وشخصيات عامة ومدوّنات. ` +
          "لا يراها إلا الضيوف الذين لديهم وصول، لذلك لن تجدها في مكان آخر.",
        "",
        "يتم الوصول خلال دقيقة وبطريقة الدفع التي تفضّلها. بسرية تامة.",
      ],
    }[lang].join("\n"),
    kb: kb.text(STOP[lang], "welcome:stop"),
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
          if (isUnreachableError(e)) {
            // Blocked the bot: the status is marked by deliveryStatus and the
            // series stops (takeDueWelcome skips blocked people).
            console.info(`[welcome] ${d.userId} blocked the bot — series stopped`);
          } else if (!(e instanceof GrammyError) || e.error_code === 429 || e.error_code >= 500) {
            // Telegram or the network failed: give the step back, the next
            // sweep tries again instead of the step being silently lost.
            console.warn("[welcome] not delivered, will retry:", (e as Error).message);
            await releaseWelcomeStep(d.userId, d.step).catch(() => {});
          } else {
            console.warn("[welcome] not delivered:", (e as Error).message);
          }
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
  bot.command("welcome", async (ctx, next) => {
    if (!opts.isAdmin(ctx.from?.id)) return next();
    if (!dbAvailable()) return void (await ctx.reply("БД не подключена (DATABASE_URL)."));
    const s = await welcomeStats(30);
    const a = await alertStats();
    const b = await winbackStats(30);
    await ctx.reply(
      [
        "<b>👋 Приветственная серия, 30 дней</b>",
        `Новых людей в боте: ${s.started}`,
        `Получили подборку: ${s.reached[0]} · «как это работает»: ${s.reached[1]} · про закрытый каталог: ${s.reached[2]}`,
        `Потом оставили заявку: ${s.requested}`,
        `Подписаны на новые анкеты (/news): ${a.subscribed} · получили за 30 дней: ${a.sent30}`,
        `Вернули давно ушедших: написали ${b.sent}, из них оставили заявку ${b.requested}`,
        "",
        "Выключить серию: /set welcome_series 0 · включить: /set welcome_series 1",
        "Выключить письма давно ушедшим: /set winback 0",
      ].join("\n"),
      { parse_mode: "HTML" },
    );
  });

  bot.callbackQuery("welcome:stop", async (ctx) => {
    await stopWelcome(ctx.from.id).catch((e) => recordBotError(e));
    await ctx.answerCallbackQuery({
      text: W.stopped[langOf(ctx.from.language_code ?? null)],
    });
    await ctx.editMessageReplyMarkup().catch(() => undefined);
  });
}
