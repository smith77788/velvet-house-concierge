import type { Bot } from "grammy";
import { isOwnerId } from "@/server/telegram-auth";
import {
  USERNAME_SHORTLIST,
  checkUsernames,
  parseUsernames,
  usernameReport,
} from "@/server/username-check";

// /usernames [@a @b …] — owner only. Checks whether the extra @usernames we
// want for this bot are still free (default: BOT_ALIASES, else the shortlist).

let running = false;

export function registerUsernames(bot: Bot): void {
  bot.command("usernames", async (ctx, next) => {
    if (!isOwnerId(ctx.from?.id)) return next();
    if (running) return void (await ctx.reply("Проверка уже идёт, подождите минуту."));
    const asked = parseUsernames(String(ctx.match ?? ""));
    const aliases = parseUsernames(process.env.BOT_ALIASES ?? "");
    const names = asked.length ? asked : aliases.length ? aliases : USERNAME_SHORTLIST;
    running = true;
    try {
      await ctx.reply(`Проверяю ${names.length} имён, это займёт до полуминуты…`);
      const rows = await checkUsernames(names);
      await ctx.reply(usernameReport(rows), { link_preview_options: { is_disabled: true } });
    } finally {
      running = false;
    }
  });
}
