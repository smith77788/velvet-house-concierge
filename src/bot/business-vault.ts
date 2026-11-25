import type { Bot } from "grammy";
import { escapeHtml as esc } from "@/server/inquiry";
import {
  archiveMessage,
  connectionOwner,
  deletedNoticeEnabled,
  markDeleted,
  saveConnection,
  vaultStatus,
  type BusinessMessageLike,
  type VaultStatus,
} from "@/server/business-vault";

// Bot side of «Хранилище» (src/server/business-vault.ts): Telegram Business
// updates from managers' own accounts. Nothing here ever answers in those
// chats; the only messages go to the manager, in their chat with the bot.

export function vaultStatusText(st: VaultStatus): string {
  const how =
    "Как подключить: Telegram → Настройки → Telegram Business → Чат-боты → укажите этого бота. " +
    "Там же можно выбрать, какие чаты ему доступны: все или только выбранные.";
  if (!st.connected) return `🗄 <b>Хранилище не подключено</b>\n\n${how}`;
  if (!st.enabled)
    return `🗄 <b>Хранилище выключено</b>\nБот отключён в Telegram Business (или закончился Premium).\n\n${how}`;
  return [
    "🗄 <b>Хранилище подключено</b>",
    `Сохранено сообщений: ${st.messages} · клиентов: ${st.clients}`,
    st.lastAt
      ? `Последнее: ${new Date(st.lastAt).toLocaleString("ru-RU", { timeZone: "Europe/Kyiv" })}`
      : "Сообщений пока не было.",
    st.encrypted
      ? "Текст хранится зашифрованным."
      : "⚠️ Ключ шифрования не задан: текст хранится открыто.",
    "",
    "Переписка видна в карточке клиента, вкладка «Чат».",
  ].join("\n");
}

export function registerBusinessVault(bot: Bot, opts: { isAdmin: (id?: number) => boolean }): void {
  const isTeam = (id: number) => opts.isAdmin(id);

  /** Manager behind a message's connection; asks Telegram once if unknown. */
  const ownerOf = async (connectionId: string | undefined): Promise<number | null> => {
    if (!connectionId) return null;
    const known = await connectionOwner(connectionId);
    if (known) return known;
    // Connected before this code was deployed: fetch and remember it.
    const c = await bot.api.getBusinessConnection(connectionId).catch(() => null);
    if (!c || !(await saveConnection(c, isTeam))) return null;
    return c.is_enabled ? c.user.id : null;
  };

  bot.on("business_connection", async (ctx) => {
    const c = ctx.update.business_connection;
    try {
      if (!(await saveConnection(c, isTeam))) return;
      const st = await vaultStatus(c.user.id);
      await ctx.api
        .sendMessage(c.user_chat_id, vaultStatusText(st), { parse_mode: "HTML" })
        .catch(() => {});
    } catch (e) {
      console.error("[vault] connection failed:", e);
    }
  });

  const archive = async (m: BusinessMessageLike) => {
    try {
      const adminId = await ownerOf(m.business_connection_id);
      if (adminId) await archiveMessage(m, adminId, isTeam);
    } catch (e) {
      console.error("[vault] archive failed:", (e as Error).message);
    }
  };
  bot.on("business_message", (ctx) => archive(ctx.update.business_message));
  bot.on("edited_business_message", (ctx) => archive(ctx.update.edited_business_message));

  bot.on("deleted_business_messages", async (ctx) => {
    const d = ctx.update.deleted_business_messages;
    try {
      const adminId = await ownerOf(d.business_connection_id);
      if (!adminId) return;
      const gone = await markDeleted(adminId, d.chat.id, d.message_ids);
      if (!gone.length || !(await deletedNoticeEnabled())) return;
      const who = esc(gone[0].name || "Клиент");
      const lines = gone
        .slice(0, 5)
        .map((g) => `«${esc((g.text || g.media || "сообщение").slice(0, 300))}»`);
      await ctx.api
        .sendMessage(
          adminId,
          `🗑 <b>${who} удалил${gone.length > 1 ? " сообщения" : " сообщение"}</b> в вашем личном чате:\n${lines.join("\n")}\n\n<i>Копия осталась в карточке клиента.</i>`,
          { parse_mode: "HTML" },
        )
        .catch(() => {});
    } catch (e) {
      console.error("[vault] delete failed:", e);
    }
  });

  bot.command("vault", async (ctx, next) => {
    if (ctx.chat?.type !== "private" || !opts.isAdmin(ctx.from?.id)) return next();
    const st = await vaultStatus(ctx.from!.id).catch(() => null);
    await ctx.reply(st ? vaultStatusText(st) : "Хранилище сейчас недоступно.", {
      parse_mode: "HTML",
    });
  });
}
