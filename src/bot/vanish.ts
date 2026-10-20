import { InlineKeyboard, type Api, type Bot, type Context } from "grammy";
import { dbAvailable } from "@/server/db";
import { guestLocale } from "@/server/inquiry";
import { withDistributedJobLock } from "@/server/distributed-job-lock";
import {
  VANISH_TIMERS,
  deleteBatches,
  isVanishTimer,
  loadVanishTimers,
  noteBotSend,
  noteVanishing,
  pendingVanishing,
  setVanishTimer,
  takeDueVanishing,
  vanishTimerOf,
} from "@/server/vanish";
import { recordBotError } from "./status";

// Bot side of the vanishing chat (see src/server/vanish.ts): the /vanish
// screen, remembering every message of guests who have it on, and the sweep
// that deletes them on time.
//
// Callback data: "vn:<minutes>" (0 = off), "vn:now" (erase now).

type Lang = "ru" | "en" | "ar";

const T = {
  ru: {
    title: "🫥 <b>Исчезающий чат</b>",
    about:
      "Сообщения в этом чате, ваши и наши, сами удаляются у обеих сторон через выбранное время. " +
      "Как секретный чат, только с консьержем.",
    now: (v: string) => `Сейчас: <b>${v}</b>`,
    off: "выключен",
    every: (v: string) => `сообщения исчезают через ${v}`,
    pending: (n: number) => `Ждут удаления: ${n}`,
    note:
      "Telegram разрешает боту удалять сообщения только первые 48 часов, поэтому самый долгий таймер — 24 часа. " +
      "Менеджер видит ваши запросы в рабочей истории, чтобы помочь. Удалить все данные совсем: /forget.",
    timer: { 60: "1 час", 360: "6 часов", 1440: "24 часа" } as Record<number, string>,
    turnOff: "Выключить",
    eraseNow: "🧹 Стереть сейчас",
    on: (v: string) => `🫥 Включено: сообщения исчезают через ${v}.`,
    turnedOff: "Исчезающий чат выключен. То, что ещё не удалилось, останется.",
    erased: (n: number) => (n ? `🧹 Стёрто сообщений: ${n}.` : "🧹 Стирать нечего."),
    unavailable: "Сейчас недоступно. Попробуйте чуть позже.",
  },
  en: {
    title: "🫥 <b>Vanishing chat</b>",
    about:
      "Messages in this chat, yours and ours, delete themselves on both sides after the time you pick. " +
      "Like a secret chat, but with your concierge.",
    now: (v: string) => `Now: <b>${v}</b>`,
    off: "off",
    every: (v: string) => `messages vanish after ${v}`,
    pending: (n: number) => `Waiting to vanish: ${n}`,
    note:
      "Telegram lets a bot delete messages only within 48 hours, so the longest timer is 24 hours. " +
      "Your manager still sees your requests in the work history to help you. To erase all your data: /forget.",
    timer: { 60: "1 hour", 360: "6 hours", 1440: "24 hours" } as Record<number, string>,
    turnOff: "Turn off",
    eraseNow: "🧹 Erase now",
    on: (v: string) => `🫥 On: messages vanish after ${v}.`,
    turnedOff: "Vanishing chat is off. Messages not deleted yet will stay.",
    erased: (n: number) => (n ? `🧹 Messages erased: ${n}.` : "🧹 Nothing to erase."),
    unavailable: "Unavailable right now. Please try a little later.",
  },
  ar: {
    title: "🫥 <b>المحادثة المختفية</b>",
    about:
      "رسائل هذه المحادثة، رسائلك ورسائلنا، تُحذف تلقائيًا من الطرفين بعد المدة التي تختارها. " +
      "مثل المحادثة السرية، لكن مع الكونسيرج.",
    now: (v: string) => `الآن: <b>${v}</b>`,
    off: "متوقفة",
    every: (v: string) => `تختفي الرسائل بعد ${v}`,
    pending: (n: number) => `بانتظار الحذف: ${n}`,
    note:
      "يسمح تيليغرام للبوت بحذف الرسائل خلال 48 ساعة فقط، لذا أطول مؤقت 24 ساعة. " +
      "يرى المدير طلباتك في سجل العمل ليساعدك. لحذف كل بياناتك: /forget.",
    timer: { 60: "ساعة", 360: "6 ساعات", 1440: "24 ساعة" } as Record<number, string>,
    turnOff: "إيقاف",
    eraseNow: "🧹 امسح الآن",
    on: (v: string) => `🫥 مفعّلة: تختفي الرسائل بعد ${v}.`,
    turnedOff: "تم إيقاف المحادثة المختفية. ما لم يُحذف بعد سيبقى.",
    erased: (n: number) => (n ? `🧹 تم مسح ${n} رسالة.` : "🧹 لا شيء للمسح."),
    unavailable: "غير متاح الآن. حاول بعد قليل.",
  },
} satisfies Record<Lang, Record<string, unknown>>;

/** Short state for other screens ("1 ч"), or null when off. */
export function vanishLabel(lang: Lang, minutes: number): string | null {
  return minutes ? (T[lang].timer[minutes] ?? null) : null;
}

export function vanishText(lang: Lang, minutes: number, pending: number): string {
  const t = T[lang];
  const state = minutes ? t.every(t.timer[minutes] ?? `${minutes}`) : t.off;
  return [
    t.title,
    "",
    t.about,
    "",
    t.now(state),
    ...(minutes && pending ? [t.pending(pending)] : []),
    "",
    `<i>${t.note}</i>`,
  ].join("\n");
}

export function vanishKeyboard(lang: Lang, minutes: number): InlineKeyboard {
  const t = T[lang];
  const kb = new InlineKeyboard();
  for (const m of VANISH_TIMERS) kb.text(`${m === minutes ? "✓ " : ""}${t.timer[m]}`, `vn:${m}`);
  kb.row();
  if (minutes) kb.text(t.eraseNow, "vn:now").text(t.turnOff, "vn:0");
  return kb;
}

export async function sendVanishScreen(ctx: Context, edit = false): Promise<void> {
  if (!ctx.from) return;
  const lang = guestLocale(ctx.from.language_code);
  if (!dbAvailable()) {
    await ctx.reply(T[lang].unavailable);
    return;
  }
  const minutes = vanishTimerOf(ctx.from.id);
  const pending = minutes ? await pendingVanishing(ctx.from.id).catch(() => 0) : 0;
  const text = vanishText(lang, minutes, pending);
  const other = { parse_mode: "HTML" as const, reply_markup: vanishKeyboard(lang, minutes) };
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

/** Delete these messages in Telegram; returns how many went. */
async function deleteNow(
  api: Api,
  rows: { chat_id: number | string; message_id: number }[],
): Promise<number> {
  let n = 0;
  for (const { chatId, ids } of deleteBatches(rows)) {
    try {
      await api.deleteMessages(chatId, ids);
      n += ids.length;
    } catch (e) {
      // Some ids already gone or too old: the rest is still worth trying one by one.
      for (const id of ids) {
        const ok = await api.deleteMessage(chatId, id).then(
          () => true,
          () => false,
        );
        if (ok) n++;
      }
      console.warn("[vanish] batch delete failed:", (e as Error).message);
    }
  }
  return n;
}

let timer: ReturnType<typeof setInterval> | null = null;

/** Every minute: refresh who has it on and delete what is due. */
export function startVanishSweep(api: Api): void {
  if (timer || !dbAvailable()) return;
  const sweep = async () => {
    try {
      await loadVanishTimers();
      await withDistributedJobLock("job:vanish", async () => {
        for (let round = 0; round < 5; round++) {
          const due = await takeDueVanishing({ limit: 1000 });
          if (!due.length) break;
          await deleteNow(api, due);
        }
      });
    } catch (e) {
      console.error("[vanish] sweep failed:", e);
      recordBotError(e);
    }
  };
  void sweep();
  timer = setInterval(sweep, 60_000);
  timer.unref?.();
}

export function registerVanish(bot: Bot, opts: { isAdmin: (id?: number) => boolean }): void {
  // Everything the bot sends through this Bot instance: replies, menus, cards.
  bot.api.config.use(async (prev, method, payload, signal) => {
    const res = await prev(method, payload, signal);
    if (res.ok) noteBotSend(method, (payload as { chat_id?: unknown }).chat_id, res.result);
    return res;
  });

  // Everything the guest writes in their own chat with the bot.
  bot.use(async (ctx, next) => {
    const m = ctx.message;
    if (m && ctx.chat?.type === "private" && ctx.from && vanishTimerOf(ctx.from.id)) {
      void noteVanishing(ctx.chat.id, [m.message_id]);
    }
    await next();
  });

  bot.command("vanish", async (ctx, next) => {
    if (opts.isAdmin(ctx.from?.id)) return next();
    await sendVanishScreen(ctx);
  });

  bot.callbackQuery("gm:vanish", async (ctx) => {
    await ctx.answerCallbackQuery();
    await sendVanishScreen(ctx);
  });

  bot.callbackQuery(/^vn:(\d{1,4}|now)$/, async (ctx) => {
    const lang = guestLocale(ctx.from.language_code);
    const t = T[lang];
    if (!dbAvailable()) {
      await ctx.answerCallbackQuery({ text: t.unavailable, show_alert: true });
      return;
    }
    try {
      if (ctx.match[1] === "now") {
        const rows = await takeDueVanishing({ chatId: ctx.from.id, limit: 2000 });
        const n = await deleteNow(ctx.api, rows);
        await ctx.answerCallbackQuery({ text: t.erased(n) });
        // The screen itself was in the queue; if it survived, redraw it.
        if (!rows.some((r) => r.message_id === ctx.callbackQuery.message?.message_id))
          await sendVanishScreen(ctx, true);
        return;
      }
      const minutes = Number(ctx.match[1]);
      if (minutes !== 0 && !isVanishTimer(minutes)) {
        await ctx.answerCallbackQuery();
        return;
      }
      await setVanishTimer(ctx.from.id, minutes);
      await ctx.answerCallbackQuery({
        text: minutes ? t.on(t.timer[minutes]) : t.turnedOff,
      });
      // The screen and the /vanish command start the countdown too.
      if (minutes) {
        const ids = [ctx.callbackQuery.message?.message_id].filter(
          (x): x is number => typeof x === "number",
        );
        await noteVanishing(ctx.from.id, ids);
      }
      await sendVanishScreen(ctx, true);
    } catch (e) {
      console.error("[vanish] action failed:", e);
      recordBotError(e);
      await ctx.answerCallbackQuery({ text: t.unavailable, show_alert: true }).catch(() => {});
    }
  });
}
