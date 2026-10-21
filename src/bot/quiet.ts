import { InlineKeyboard, type Bot, type Context } from "grammy";
import { dbAvailable } from "@/server/db";
import { guestLocale } from "@/server/inquiry";
import {
  GST,
  MSK,
  NIGHT_FROM,
  NIGHT_TO,
  isQuietMode,
  loadQuiet,
  quietBody,
  quietOf,
  setQuiet,
  type QuietMode,
} from "@/server/quiet";
import { recordBotError } from "./status";

// Bot side of quiet notifications (see src/server/quiet.ts): the /quiet
// screen and the transformer that sends silently to whoever asked for it.
//
// Callback data: "qt:night" | "qt:always" | "qt:off" | "qt:tz:<msk|gst>".

type Lang = "ru" | "en" | "ar";

const ZONES = { msk: MSK, gst: GST } as const;
type Zone = keyof typeof ZONES;

const hours = `${NIGHT_FROM}:00–0${NIGHT_TO}:00`;

const T = {
  ru: {
    title: "🔕 <b>Тихие уведомления</b>",
    about:
      "Наши сообщения приходят без звука и вибрации: телефон на столе за ужином или на работе не выдаст, кто пишет. " +
      "Сообщения и счётчик непрочитанных остаются, пропадает только звук.",
    now: (v: string) => `Сейчас: <b>${v}</b>`,
    off: "выключено",
    night: (z: string) => `ночью, ${hours} (${z})`,
    always: "всегда без звука",
    zone: { msk: "по Москве", gst: "по Дубаю" } as Record<Zone, string>,
    bNight: "🌙 Ночью",
    bAlways: "🔕 Всегда",
    bOff: "🔔 Выключить",
    saved: "Сохранено",
    unavailable: "Сейчас недоступно. Попробуйте чуть позже.",
    note: "Звук самого Telegram для этого чата настраивается в его меню, это отдельно.",
  },
  en: {
    title: "🔕 <b>Quiet notifications</b>",
    about:
      "Our messages arrive without sound or vibration, so a phone on the table at dinner or at work doesn't give away who's writing. " +
      "Messages and the unread badge stay; only the sound goes.",
    now: (v: string) => `Now: <b>${v}</b>`,
    off: "off",
    night: (z: string) => `at night, ${hours} (${z})`,
    always: "always silent",
    zone: { msk: "Moscow time", gst: "Dubai time" } as Record<Zone, string>,
    bNight: "🌙 At night",
    bAlways: "🔕 Always",
    bOff: "🔔 Turn off",
    saved: "Saved",
    unavailable: "Unavailable right now. Please try a little later.",
    note: "Telegram's own sound for this chat is set in the chat menu; that is separate.",
  },
  ar: {
    title: "🔕 <b>إشعارات صامتة</b>",
    about:
      "تصل رسائلنا دون صوت أو اهتزاز، فلا يكشف الهاتف على الطاولة في العشاء أو العمل من يكتب. " +
      "تبقى الرسائل وعدّاد غير المقروء، ويختفي الصوت فقط.",
    now: (v: string) => `الآن: <b>${v}</b>`,
    off: "متوقفة",
    night: (z: string) => `ليلًا، ${hours} (${z})`,
    always: "دائمًا بلا صوت",
    zone: { msk: "بتوقيت موسكو", gst: "بتوقيت دبي" } as Record<Zone, string>,
    bNight: "🌙 ليلًا",
    bAlways: "🔕 دائمًا",
    bOff: "🔔 إيقاف",
    saved: "تم الحفظ",
    unavailable: "غير متاح الآن. حاول بعد قليل.",
    note: "صوت تيليغرام نفسه لهذه المحادثة يُضبط من قائمتها، وهذا أمر منفصل.",
  },
} satisfies Record<Lang, Record<string, unknown>>;

function zoneOf(offset: number): Zone {
  return offset === GST ? "gst" : "msk";
}

/** Default zone for someone who has not picked one: Dubai for Arabic speakers. */
export function defaultZone(lang: Lang): Zone {
  return lang === "ar" ? "gst" : "msk";
}

export function quietText(lang: Lang, s: { mode: QuietMode; offset: number } | null): string {
  const t = T[lang];
  const state = !s ? t.off : s.mode === "always" ? t.always : t.night(t.zone[zoneOf(s.offset)]);
  return [t.title, "", t.about, "", t.now(state), "", `<i>${t.note}</i>`].join("\n");
}

export function quietKeyboard(
  lang: Lang,
  s: { mode: QuietMode; offset: number } | null,
): InlineKeyboard {
  const t = T[lang];
  const mark = (on: boolean, label: string) => (on ? `✓ ${label}` : label);
  const kb = new InlineKeyboard()
    .text(mark(s?.mode === "night", t.bNight), "qt:night")
    .text(mark(s?.mode === "always", t.bAlways), "qt:always")
    .row();
  if (s?.mode === "night") {
    const z = zoneOf(s.offset);
    kb.text(mark(z === "msk", t.zone.msk), "qt:tz:msk")
      .text(mark(z === "gst", t.zone.gst), "qt:tz:gst")
      .row();
  }
  if (s) kb.text(t.bOff, "qt:off");
  return kb;
}

export async function sendQuietScreen(ctx: Context, edit = false): Promise<void> {
  if (!ctx.from) return;
  const lang = guestLocale(ctx.from.language_code);
  if (!dbAvailable()) {
    await ctx.reply(T[lang].unavailable);
    return;
  }
  const s = quietOf(ctx.from.id);
  const text = quietText(lang, s);
  const other = { parse_mode: "HTML" as const, reply_markup: quietKeyboard(lang, s) };
  if (edit) {
    try {
      await ctx.editMessageText(text, other);
      return;
    } catch (e) {
      if (String((e as Error).message).includes("not modified")) return;
    }
  }
  await ctx.reply(text, other);
}

let refresh: ReturnType<typeof setInterval> | null = null;

export function registerQuiet(bot: Bot, opts: { isAdmin: (id?: number) => boolean }): void {
  // Every send through this Bot instance arrives silently when asked for.
  bot.api.config.use((prev, method, payload, signal) =>
    prev(method, quietBody(method, payload as Record<string, unknown>) as typeof payload, signal),
  );

  if (dbAvailable() && !refresh) {
    const load = () =>
      loadQuiet().catch((e) => console.warn("[quiet] load failed:", (e as Error).message));
    void load();
    // Other replicas change settings too.
    refresh = setInterval(load, 5 * 60_000);
    refresh.unref?.();
  }

  bot.command("quiet", async (ctx, next) => {
    if (opts.isAdmin(ctx.from?.id)) return next();
    await sendQuietScreen(ctx);
  });

  bot.callbackQuery("gm:quiet", async (ctx) => {
    await ctx.answerCallbackQuery();
    await sendQuietScreen(ctx);
  });

  bot.callbackQuery(/^qt:(night|always|off|tz:(msk|gst))$/, async (ctx) => {
    const lang = guestLocale(ctx.from.language_code);
    const t = T[lang];
    if (!dbAvailable()) {
      await ctx.answerCallbackQuery({ text: t.unavailable, show_alert: true });
      return;
    }
    try {
      const cur = quietOf(ctx.from.id);
      const choice = ctx.match[1];
      if (choice === "off") await setQuiet(ctx.from.id, null);
      else if (ctx.match[2]) {
        await setQuiet(ctx.from.id, "night", ZONES[ctx.match[2] as Zone]);
      } else if (isQuietMode(choice)) {
        await setQuiet(ctx.from.id, choice, cur?.offset ?? ZONES[defaultZone(lang)]);
      }
      await ctx.answerCallbackQuery({ text: t.saved });
      await sendQuietScreen(ctx, true);
    } catch (e) {
      console.error("[quiet] action failed:", e);
      recordBotError(e);
      await ctx.answerCallbackQuery({ text: t.unavailable, show_alert: true }).catch(() => {});
    }
  });
}
