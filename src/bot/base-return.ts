import type { Api, Bot } from "grammy";
import {
  INVITE_RE,
  announceReturn,
  declineByToken,
  openInvite,
  openReply,
  sendRepeatReminders,
} from "@/server/base-return";
import { dbAvailable } from "@/server/db";
import { withDistributedJobLock } from "@/server/distributed-job-lock";
import { guestHoursNow } from "@/server/reminders";
import { getBotStatus, recordBotError } from "./status";

// «Именной ключ»: a person from the agency's base opens their personal link
// (?start=hi_<token>) or taps «Не писать мне» under the bot's message.

const STOPPED = {
  ru: "Хорошо, больше не напишем. Если понадобится, просто напишите сюда.",
  en: "Done, we won’t write again. If you ever need us, just write here.",
} as const;

export function registerBaseReturn(bot: Bot): void {
  bot.command("start", async (ctx, next) => {
    const m = INVITE_RE.exec(String(ctx.match ?? ""));
    if (!m || !ctx.from) return next();
    try {
      const r = await openInvite(m[1], ctx.from);
      const reply = openReply(r, ctx.from.language_code);
      await ctx.reply(reply.text, { parse_mode: "HTML", reply_markup: reply.reply_markup });
      await announceReturn(r, ctx.from);
    } catch (e) {
      console.error("[base-return] open failed:", e);
      recordBotError(e);
      return next();
    }
  });

  bot.callbackQuery(/^hi_stop:([A-Za-z0-9_-]{12,32})$/, async (ctx) => {
    const lang = (ctx.from.language_code ?? "ru").startsWith("ru") ? "ru" : "en";
    await declineByToken(ctx.match[1], ctx.from.id).catch((e) => {
      console.error("[base-return] decline failed:", e);
      recordBotError(e);
    });
    await ctx.answerCallbackQuery();
    await ctx.editMessageReplyMarkup().catch(() => {});
    await ctx.reply(STOPPED[lang]);
  });
}

let repeatTimer: ReturnType<typeof setInterval> | null = null;

/**
 * Guests whose own rhythm says it is time for another evening get the bot's
 * gentle reminder without anyone pressing a button: hourly, in the guests'
 * daytime, a small daily batch (see sendRepeatReminders).
 */
export function startRepeatReminders(api: Api): void {
  if (repeatTimer || !dbAvailable()) return;
  const sweep = async () => {
    if (!guestHoursNow()) return;
    const username = getBotStatus().username;
    if (!username) return;
    try {
      await withDistributedJobLock("job:repeat-reminders", async () => {
        const r = await sendRepeatReminders(api, username, { pauseMs: 1_000 });
        if (r.sent || r.failed)
          console.log(`[base-return] repeat reminders: sent ${r.sent}, failed ${r.failed}`);
      });
    } catch (e) {
      console.error("[base-return] repeat sweep failed:", e);
      recordBotError(e);
    }
  };
  setTimeout(sweep, 240_000).unref?.();
  repeatTimer = setInterval(sweep, 60 * 60_000);
  repeatTimer.unref?.();
}
