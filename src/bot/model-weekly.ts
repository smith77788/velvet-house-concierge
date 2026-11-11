import { InlineKeyboard, type Api, type Bot } from "grammy";
import { dbAvailable } from "@/server/db";
import { todayKey } from "@/lib/calendar";
import { weekday } from "@/server/digest";
import { agencyHour } from "@/server/reminders";
import { withDistributedJobLock } from "@/server/distributed-job-lock";
import {
  MODEL_WEEKLY_HOUR,
  modelWeeklyText,
  stopModelWeekly,
  takeDueModelWeeklies,
  type DueModelWeekly,
} from "@/server/model-weekly";

// Bot side of the models' Monday report (see src/server/model-weekly.ts).

export const STOP = "mweekly:stop";

export function modelWeeklyKeyboard(d: DueModelWeekly, webAppUrl: string): InlineKeyboard {
  const kb = new InlineKeyboard();
  const app = webAppUrl.startsWith("https://") ? webAppUrl : "";
  if (app) kb.webApp("📈 Открыть кабинет", `${app}/studio`).row();
  if (d.profiles.some((p) => p.tips.includes("agent")))
    kb.text("🤖 Настроить агента", "mweekly:agent").row();
  kb.text("Не присылать отчёт", STOP);
  return kb;
}

/** The week key (today) on Monday after MODEL_WEEKLY_HOUR agency time, otherwise null. */
export function reportDue(now = new Date(), hour = agencyHour(now)): string | null {
  const today = todayKey(now);
  return weekday(today) === 1 && hour >= MODEL_WEEKLY_HOUR ? today : null;
}

export function registerModelWeekly(bot: Bot): void {
  bot.callbackQuery(STOP, async (ctx) => {
    await stopModelWeekly(ctx.from.id).catch((e) => console.error("[model-weekly] stop:", e));
    await ctx.answerCallbackQuery({
      text: "Больше не пришлём. Статистика всегда есть в кабинете.",
    });
    await ctx.editMessageReplyMarkup({ reply_markup: undefined }).catch(() => undefined);
  });
  bot.callbackQuery("mweekly:agent", async (ctx) => {
    await ctx.answerCallbackQuery();
    await ctx.reply("Отправьте команду /agent, и бот проведёт по настройке за минуту.");
  });
}

let timer: ReturnType<typeof setInterval> | null = null;

/** Every 10 minutes: on Monday afternoon, a batch of reports until everyone has one. */
export function startModelWeekly(api: Api, webAppUrl: string): void {
  if (timer || !dbAvailable()) return;
  const sweep = () =>
    void withDistributedJobLock("job:model-weekly", async () => {
      const week = reportDue();
      if (!week) return;
      for (const d of await takeDueModelWeeklies(week)) {
        await api
          .sendMessage(d.userId, modelWeeklyText(d), {
            parse_mode: "HTML",
            link_preview_options: { is_disabled: true },
            reply_markup: modelWeeklyKeyboard(d, webAppUrl),
          })
          .catch((e) => console.warn("[model-weekly] not delivered:", (e as Error).message));
      }
    }).catch((e) => console.error("[model-weekly] sweep failed:", e));
  setTimeout(sweep, 240_000).unref?.();
  timer = setInterval(sweep, 10 * 60_000);
  timer.unref?.();
}
