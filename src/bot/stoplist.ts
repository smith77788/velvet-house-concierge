import type { Bot } from "grammy";
import { hasPerm } from "@/server/telegram-auth";
import { escapeHtml } from "@/server/html";
import {
  addToStoplist,
  listStoplist,
  removeFromStoplist,
  stoplistEntry,
} from "@/server/client-stoplist";
import { RISK_STOP_CALLBACK, sharedContactReason } from "@/server/lead-risk";
import { setBanByTg } from "@/server/client-ban";
import { isBannedId } from "@/server/telegram-auth";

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

const BAN_HELP =
  "Полная блокировка: человек не может пользоваться ботом, мини-приложением и оставлять заявки.\n" +
  "/ban ID причина — заблокировать\n" +
  "/unban ID — снять блокировку\n" +
  "ID — Telegram ID из карточки заявки или клиента. То же самое — кнопка " +
  "«⛔ Заблокировать полностью» в карточке клиента в админке.";

export function registerStoplist(bot: Bot, opts: { isAdmin: (id?: number) => boolean }): void {
  bot.command(["ban", "unban"], async (ctx, next) => {
    const from = ctx.from;
    if (!from || !opts.isAdmin(from.id) || !hasPerm(from.id, "leads")) return next();
    const unban = (ctx.message?.text ?? "").trim().toLowerCase().startsWith("/unban");
    const [rawId, ...rest] = (ctx.match ?? "").trim().split(/\s+/).filter(Boolean);
    const target = Number(rawId);
    if (!Number.isSafeInteger(target) || target <= 0) return ctx.reply(BAN_HELP);
    if (!unban && opts.isAdmin(target))
      return ctx.reply("Это сотрудник агентства, его нельзя заблокировать.");
    const was = isBannedId(target);
    const res = await setBanByTg(target, !unban, from, rest.join(" "));
    if (!res.ok)
      return ctx.reply(
        res.reason === "staff"
          ? "Это сотрудник агентства, его нельзя заблокировать."
          : res.reason === "no_db"
            ? "База данных не подключена, блокировка не сохранится."
            : BAN_HELP,
      );
    if (unban)
      return ctx.reply(
        was ? `✓ Блокировка с ${target} снята.` : `Пользователь ${target} не был заблокирован.`,
      );
    return ctx.reply(
      `⛔️ Пользователь ${target} заблокирован полностью: бот ему не отвечает, ` +
        `приложение и заявки закрыты. Снять: /unban ${target}`,
    );
  });

  // "⛔️ Тоже в стоп-лист" under a request whose contact matched a listed
  // client (src/server/lead-risk.ts): the new account gets the same reason.
  bot.callbackQuery(new RegExp(`^${RISK_STOP_CALLBACK}:(\\d+):(\\d+)$`), async (ctx) => {
    const from = ctx.from;
    if (!opts.isAdmin(from.id) || !hasPerm(from.id, "leads")) {
      await ctx.answerCallbackQuery({ text: "Нет доступа." });
      return;
    }
    const target = Number(ctx.match[1]);
    const listed = Number(ctx.match[2]);
    if (opts.isAdmin(target)) {
      await ctx.answerCallbackQuery({ text: "Это сотрудник агентства." });
      return;
    }
    const source = await stoplistEntry(listed);
    if (!source) {
      await ctx.answerCallbackQuery({ text: `Клиента ${listed} уже нет в стоп-листе.` });
      return;
    }
    if (await stoplistEntry(target)) {
      await ctx.answerCallbackQuery({ text: "Этот аккаунт уже в стоп-листе." });
      return;
    }
    const who = from.username ? `@${from.username}` : from.first_name;
    await addToStoplist(target, sharedContactReason(listed, source.reason), who ?? null);
    await ctx.answerCallbackQuery({ text: "Добавлен в стоп-лист." });
    await ctx.reply(
      `⛔️ Клиент ${target} в стоп-листе: тот же контакт, что у ${listed}. ` +
        `Убрать: /stoplist del ${target}`,
    );
  });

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
