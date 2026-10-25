import type { Bot } from "grammy";
import { dbAvailable } from "@/server/db";
import { escapeHtml as esc } from "@/server/inquiry";
import {
  parseRub,
  perHead,
  setSourceCost,
  sourceCosts,
  sourceLink,
  sourceName,
  sourceReport,
} from "@/server/sources";

// /sources for admins: which links bring people, requests and payments.
//   /sources            the last 30 days
//   /sources 7          another period
//   /sources new lux    a tracked link for a channel or ad placement
//   /sources cost lux 5000   what the placement cost in total (0 removes it)

const pct = (part: number, whole: number) =>
  whole > 0 ? `${Math.round((part / whole) * 100)}%` : "—";

export function registerSources(bot: Bot, opts: { isAdmin: (id?: number) => boolean }): void {
  bot.command("sources", async (ctx, next) => {
    if (!opts.isAdmin(ctx.from?.id)) return next();
    const arg = ctx.match?.toString().trim() ?? "";
    const create = /^new\s+(.+)$/i.exec(arg);
    if (create) {
      const name = sourceName(create[1]);
      if (!name) {
        await ctx.reply("Название из латинских букв и цифр, например: /sources new lux_moscow");
        return;
      }
      const link = sourceLink(ctx.me.username, name);
      await ctx.reply(
        [
          `Ссылка для «${esc(name)}»:`,
          `<code>${esc(link)}</code>`,
          "",
          "Дайте её только этому каналу или рекламе. Сколько людей по ней пришло, написало и оплатило, покажет /sources.",
        ].join("\n"),
        { parse_mode: "HTML", link_preview_options: { is_disabled: true } },
      );
      return;
    }
    if (!dbAvailable()) {
      await ctx.reply("База не подключена, отчёт недоступен.");
      return;
    }
    const cost = /^cost\s+(\S+)\s+(.+)$/i.exec(arg);
    if (/^cost\b/i.test(arg)) {
      const name = cost ? sourceName(cost[1]) : null;
      const rub = cost ? parseRub(cost[2]) : null;
      if (!name || rub === null) {
        await ctx.reply(
          "Сколько всего заплатили за рекламу по ссылке, например: /sources cost lux_moscow 5000",
        );
        return;
      }
      await setSourceCost(name, rub);
      await ctx.reply(
        rub === 0
          ? `Стоимость для «${name}» удалена.`
          : `Записал: «${name}» стоила ${rub.toLocaleString("ru-RU")} ₽. Цена заявки и оплаты видна в /sources.`,
      );
      return;
    }
    const days = Math.min(366, Math.max(1, Number.parseInt(arg, 10) || 30));
    const rows = await sourceReport(days);
    const lines = [`<b>📈 Откуда пришли люди, ${days} дн.</b>`, ""];
    if (!rows.length) {
      lines.push("Новых людей в боте за этот период нет.");
    } else {
      for (const r of rows.slice(0, 25)) {
        lines.push(
          `${r.own ? "🔗" : "•"} <b>${esc(r.label)}</b>: ${r.people} чел. · заявки ${r.requested} (${pct(r.requested, r.people)}) · оплатили ${r.paid}`,
        );
      }
    }
    const costs = await sourceCosts();
    if (costs.length) {
      lines.push("", "<b>💰 Во что обошлась реклама (за всё время)</b>");
      for (const c of costs) {
        lines.push(
          `<b>${esc(c.name)}</b>: ${c.rub.toLocaleString("ru-RU")} ₽ · человек ${perHead(c.rub, c.people)} · заявка ${perHead(c.rub, c.requested)} · оплата ${perHead(c.rub, c.paid)}`,
        );
      }
    }
    lines.push(
      "",
      "🔗 ваши ссылки для рекламы. Новая ссылка: /sources new название_канала",
      "Записать, сколько заплатили: /sources cost название_канала 5000",
    );
    await ctx.reply(lines.join("\n"), { parse_mode: "HTML" });
  });
}
