import type { Bot } from "grammy";
import { hasPerm } from "@/server/telegram-auth";
import { escapeHtml } from "@/server/html";
import { addToStoplist, listStoplist, removeFromStoplist } from "@/server/client-stoplist";

// The agency's client stop list for managers with the "leads" right:
//   /stoplist                    who is on it
//   /stoplist add ID reason      add (or change the reason)
//   /stoplist del ID             take off
// The ID is the Telegram ID shown on every request card.

const HELP =
  "Стоп-лист клиентов агентства.\n" +
  "/stoplist add ID причина — добавить (например, не пришёл, грубил модели, фальшивый чек)\n" +
  "/stoplist del ID — убрать\n" +
  "ID — Telegram ID из карточки заявки. Клиент об этом не узнаёт: заявки от него " +
  "приходят с красной пометкой, чаты с моделями и контакты для него закрыты.";

export function registerStoplist(bot: Bot, opts: { isAdmin: (id?: number) => boolean }): void {
  bot.command("stoplist", async (ctx, next) => {
    const from = ctx.from;
    if (!from || !opts.isAdmin(from.id) || !hasPerm(from.id, "leads")) return next();
    const [action, rawId, ...rest] = (ctx.match ?? "").trim().split(/\s+/).filter(Boolean);
    const target = Number(rawId);
    const valid = Number.isSafeInteger(target) && target > 0;
    if (action === "add") {
      const reason = rest.join(" ").trim();
      if (!valid || !reason) return ctx.reply(HELP);
      if (opts.isAdmin(target)) return ctx.reply("Это сотрудник агентства, его нельзя добавить.");
      const who = from.username ? `@${from.username}` : from.first_name;
      await addToStoplist(target, reason, who ?? null);
      return ctx.reply(
        `⛔️ Клиент ${target} в стоп-листе: ${reason}.\n` +
          "Его заявки придут с пометкой, чаты с моделями и контакты закрыты. Убрать: " +
          `/stoplist del ${target}`,
      );
    }
    if (action === "del") {
      if (!valid) return ctx.reply(HELP);
      return ctx.reply(
        (await removeFromStoplist(target))
          ? `Клиент ${target} убран из стоп-листа.`
          : `Клиента ${target} нет в стоп-листе.`,
      );
    }
    const rows = await listStoplist();
    if (!rows.length) return ctx.reply(`Стоп-лист пуст.\n\n${HELP}`);
    const lines = rows.map(
      (r) =>
        `<code>${r.userId}</code> · ${escapeHtml(r.reason)}` +
        (r.addedBy ? ` · ${escapeHtml(r.addedBy)}` : ""),
    );
    return ctx.reply(`<b>Стоп-лист</b>\n${lines.join("\n")}\n\nУбрать: /stoplist del ID`, {
      parse_mode: "HTML",
    });
  });
}
