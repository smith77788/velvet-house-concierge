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
    await ctx.reply(`Проверяю ${names.length} имён, это займёт до полуминуты…`);
    // In the background: the bot handles one update at a time, and half a
    // minute of page fetches would keep every guest waiting.
    void checkUsernames(names)
      .then((rows) =>
        ctx.reply(usernameReport(rows), { link_preview_options: { is_disabled: true } }),
      )
      .catch((e) => {
        console.error("[usernames] check failed:", e);
        return ctx.reply("Проверка не удалась, попробуйте позже.").catch(() => undefined);
      })
      .finally(() => {
        running = false;
      });
  });
}
