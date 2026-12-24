import { InlineKeyboard, type Bot, type Context } from "grammy";
import { dbAvailable } from "@/server/db";
import { botBlockedAt } from "@/server/bot-reachability";
import { isBannedId, isOwnerId } from "@/server/telegram-auth";
import { setBanByClient } from "@/server/client-ban";
import { CLIENT_STATUSES, clientRowById, listClients, type ClientRow } from "@/server/crm";
import { escapeHtml as esc } from "@/server/inquiry";
import { keepMessage } from "./screen";
import { allowSectionArt } from "./section-art";
import { recordBotError } from "./status";

// Owner-only user management from the bot: find a client by @username, name, id,
// or by forwarding their message, see a compact card (status, activity, requests,
// payments) and block / unblock them, or open the full card in the web admin.
//
// Callback data: "usr:new" · "usr:card:<id>" · "usr:ban:<id>" · "usr:unban:<id>".

const WAIT_MS = 10 * 60_000;
const awaiting = new Map<number, number>();
const MAX = 8;

const statusLabel = (s: string) => CLIENT_STATUSES.find((x) => x.value === s)?.label ?? s;

const fmtDate = (iso: string | Date | null): string => {
  if (!iso) return "—";
  try {
    return new Intl.DateTimeFormat("ru-RU", {
      day: "2-digit",
      month: "short",
      year: "numeric",
      timeZone: "Europe/Moscow",
    }).format(iso instanceof Date ? iso : new Date(iso));
  } catch {
    return "—";
  }
};

const nameOf = (r: ClientRow): string =>
  r.display_name ||
  [r.first_name, r.last_name].filter(Boolean).join(" ") ||
  (r.tg_username ? `@${r.tg_username}` : r.tg_user_id ? `Telegram ${r.tg_user_id}` : "Без имени");

const isBanned = (r: ClientRow): boolean =>
  r.status === "blocked" || (!!r.tg_user_id && isBannedId(Number(r.tg_user_id)));

function cardText(r: ClientRow, confirmedBlock: Date | null): string {
  const handle = r.tg_username
    ? `@${esc(r.tg_username)}`
    : r.tg_user_id
      ? `ID ${r.tg_user_id}`
      : "—";
  const lines = [
    `👤 <b>${esc(nameOf(r))}</b>`,
    `${handle}${r.is_premium ? " · Premium" : ""}`,
    `Статус: <b>${esc(statusLabel(r.status))}</b>${isBanned(r) ? " · 🚫 заблокирован" : ""}`,
  ];
  if (r.city) lines.push(`📍 ${esc(r.city)}`);
  if (r.tags.length) lines.push(`🏷 ${esc(r.tags.join(", "))}`);
  lines.push(
    `📨 Заявки: ${r.leads_total} (открытых ${r.leads_open})` +
      (r.last_lead_at ? ` · последняя ${fmtDate(r.last_lead_at)}` : ""),
  );
  if (r.stars_total || r.member_until) {
    lines.push(
      [
        r.stars_total ? `⭐ ${r.stars_total}` : "",
        r.member_until ? `💎 доступ до ${fmtDate(r.member_until)}` : "",
      ]
        .filter(Boolean)
        .join(" · "),
    );
  }
  lines.push(
    `🕑 Активность: ${fmtDate(r.last_seen_at)} · уведомления ${r.notify_status ? "вкл" : "выкл"}`,
  );
  lines.push(
    confirmedBlock
      ? `🚫 Заблокировал бота ${fmtDate(confirmedBlock)}: сообщения не доходят`
      : "🤖 Блокировка этого бота не подтверждена",
  );
  return lines.join("\n");
}

function cardKb(r: ClientRow, app: string): InlineKeyboard {
  const kb = new InlineKeyboard();
  if (isBanned(r)) kb.text("✅ Разблокировать", `usr:unban:${r.id}`);
  else kb.text("🚫 Заблокировать", `usr:ban:${r.id}`);
  kb.row();
  if (app.startsWith("https://")) kb.webApp("🖥 Полная карточка в админке", `${app}/admin`).row();
  kb.text("🔎 Новый поиск", "usr:new");
  return kb;
}

export function registerUsers(bot: Bot, opts: { webAppUrl: string }): void {
  const app = opts.webAppUrl;

  const ask = async (ctx: Context) => {
    if (!ctx.from || !isOwnerId(ctx.from.id)) return;
    if (!dbAvailable()) return void (await ctx.reply("База недоступна."));
    awaiting.set(ctx.from.id, Date.now() + WAIT_MS);
    await ctx.reply(
      "<b>👤 Пользователи</b>\n\nПришлите <b>@username</b>, имя, телефон или ID — или " +
        "перешлите сюда любое сообщение этого пользователя. Покажу карточку и действия.",
      { parse_mode: "HTML", ...allowSectionArt(keepMessage()) },
    );
  };

  const scopedText = async (ctx: Context, r: ClientRow) => {
    const userId = Number(r.tg_user_id);
    const blockedAt =
      Number.isSafeInteger(userId) && userId > 0 ? await botBlockedAt(userId, ctx.me.id) : null;
    return cardText(r, blockedAt);
  };

  const showCard = async (ctx: Context, r: ClientRow, copy?: string) => {
    await ctx.reply(copy ?? (await scopedText(ctx, r)), {
      parse_mode: "HTML",
      ...keepMessage(),
      reply_markup: cardKb(r, app),
    });
  };

  const search = async (ctx: Context, query: string, forwardedId?: number) => {
    if (!dbAvailable()) return void (await ctx.reply("База недоступна."));
    try {
      // A forwarded message gives the exact Telegram id; otherwise free search.
      const q = forwardedId ? String(forwardedId) : query.trim();
      if (!q) return void (await ctx.reply("Пусто. Пришлите @username, имя или ID."));
      const { rows, total } = await listClients({ q, limit: MAX, sort: "activity" });
      if (!rows.length)
        return void (await ctx.reply(
          forwardedId
            ? "Этот пользователь ещё не писал боту — карточки пока нет."
            : "Никого не нашёл. Попробуйте @username или ID.",
          keepMessage(),
        ));
      if (rows.length === 1) return void (await showCard(ctx, rows[0]));
      const kb = new InlineKeyboard();
      for (const r of rows) {
        const tag = r.tg_username
          ? ` · @${r.tg_username}`
          : r.tg_user_id
            ? ` · ${r.tg_user_id}`
            : "";
        kb.text(`${nameOf(r)}${tag}`.slice(0, 60), `usr:card:${r.id}`).row();
      }
      kb.text("🔎 Новый поиск", "usr:new");
      await ctx.reply(
        `Нашёл ${total > MAX ? `${MAX} из ${total}` : total}. Выберите пользователя:`,
        { ...keepMessage(), reply_markup: kb },
      );
    } catch (e) {
      recordBotError(e);
      await ctx.reply("Не удалось найти. Попробуйте ещё раз.").catch(() => {});
    }
  };

  bot.command("user", async (ctx, next) => {
    if (!ctx.from || !isOwnerId(ctx.from.id) || ctx.chat?.type !== "private") return next();
    const q = (ctx.match ?? "").toString().trim();
    if (q) {
      awaiting.delete(ctx.from.id);
      await search(ctx, q);
    } else await ask(ctx);
  });

  bot.callbackQuery("usr:new", async (ctx) => {
    await ctx.answerCallbackQuery();
    await ask(ctx);
  });

  bot.callbackQuery(/^usr:card:([0-9a-f-]{36})$/, async (ctx) => {
    await ctx.answerCallbackQuery();
    if (!isOwnerId(ctx.from.id)) return;
    const r = await clientRowById(ctx.match[1]).catch(() => null);
    if (!r) return void (await ctx.reply("Карточка не найдена.", keepMessage()));
    await showCard(ctx, r);
  });

  bot.callbackQuery(/^usr:(ban|unban):([0-9a-f-]{36})$/, async (ctx) => {
    if (!isOwnerId(ctx.from.id))
      return void (await ctx.answerCallbackQuery({ text: "Недостаточно прав." }));
    const banned = ctx.match[1] === "ban";
    const res = await setBanByClient(ctx.match[2], banned, {
      id: ctx.from.id,
      username: ctx.from.username,
      first_name: ctx.from.first_name,
    }).catch(() => null);
    if (!res || !res.ok) {
      const why =
        res && !res.ok && res.reason === "staff"
          ? "Это сотрудник — его нельзя заблокировать."
          : "Не удалось изменить статус.";
      return void (await ctx.answerCallbackQuery({ text: why, show_alert: true }));
    }
    await ctx.answerCallbackQuery({ text: banned ? "Заблокирован" : "Разблокирован" });
    const r = await clientRowById(ctx.match[2]).catch(() => null);
    if (r) {
      const copy = await scopedText(ctx, r);
      await ctx
        .editMessageText(copy, { parse_mode: "HTML", reply_markup: cardKb(r, app) })
        .catch(() => showCard(ctx, r, copy));
    }
  });

  // While awaiting a query: free text or a forwarded user message.
  bot.on("message", async (ctx, next) => {
    const uid = ctx.from?.id;
    if (!uid || !awaiting.has(uid) || ctx.chat.type !== "private") return next();
    if ((awaiting.get(uid) ?? 0) < Date.now()) {
      awaiting.delete(uid);
      return next();
    }
    if (ctx.message.text?.startsWith("/")) {
      awaiting.delete(uid);
      return next();
    }
    awaiting.delete(uid);
    // A forwarded user message gives the exact id (unless the sender is hidden).
    const origin = ctx.message.forward_origin;
    const fwd = origin?.type === "user" ? origin.sender_user.id : undefined;
    await search(ctx, ctx.message.text ?? "", fwd);
  });
}
