/* eslint-disable @typescript-eslint/no-explicit-any */
import { InlineKeyboard, type Bot } from "grammy";
import { adminIds } from "@/server/telegram-auth";
import { dbAvailable } from "@/server/db";
import { escapeHtml as esc } from "@/server/inquiry";
import { chatFlag } from "@/server/listings";
import { contactLinks, contactLines } from "@/lib/contacts";
import {
  MAX_NEW_CHATS_PER_DAY,
  MAX_UNANSWERED,
  NUDGE_AFTER_HOURS,
  activeChat,
  chatForReply,
  chatMessages,
  chatRetentionDays,
  chatTarget,
  chatsOf,
  clearActive,
  clientAlias,
  closeChatReports,
  getChat,
  getContacts,
  markContactsShared,
  newChatsToday,
  openChat,
  purgeOldChats,
  recordChatReport,
  rememberChatRelay,
  setActive,
  setChatStatus,
  storeChatMessage,
  takeChatsToNudge,
  type ChatMessage,
  type ModelChat,
} from "@/server/model-chat";
import { describeMessage } from "./relay";
import { recordBotError } from "./status";

// Anonymous client ⇄ model chat through the bot (storage and rules in
// src/server/model-chat.ts).
//
// A client opens it from a profile: t.me/<bot>?start=m_<profile id>. From then
// on their plain messages go to that profile's owner (the model herself, or the
// agency that placed her) until they leave with /stop. The owner answers with
// Reply on a relayed message or with the «Ответить» button. The bot copies
// every message, so neither side sees the other's Telegram account; media is
// sent with protect_content (no forwarding or saving). The owner can share her
// contacts with one button, block the client, or report the conversation;
// the client can report it too. Admins see every conversation in /admin.

type Options = { isAdmin: (id?: number) => boolean; webAppUrl: string };

type Side = "client" | "model";

const MAX_TEXT = 4096;
const SWEEP_MS = 15 * 60_000;

function sideOf(chat: ModelChat, userId: number): Side | null {
  if (chat.client_tg_id === userId) return "client";
  if (chat.recipient_tg_id === userId) return "model";
  return null;
}

/** "Анна" for the client; "Гость A7F3 · анкета Анна" for the model. */
function peerTitle(chat: ModelChat, forSide: Side): string {
  return forSide === "client"
    ? chat.profile_name
    : `${clientAlias(chat.id)} · анкета ${chat.profile_name}`;
}

function modelKb(chat: ModelChat): InlineKeyboard {
  return new InlineKeyboard()
    .text("↩️ Ответить", `mc:act:${chat.id}`)
    .text("📇 Мои контакты", `mc:share:${chat.id}`)
    .row()
    .text("🚫 Заблокировать", `mc:block:${chat.id}`)
    .text("⚠️ Жалоба", `mc:rep:${chat.id}`);
}

function clientKb(chat: ModelChat, active: boolean): InlineKeyboard | undefined {
  if (active) return undefined;
  return new InlineKeyboard().text(
    `↩️ Ответить: ${chat.profile_name}`.slice(0, 60),
    `mc:act:${chat.id}`,
  );
}

function historyLines(msgs: ChatMessage[], chat: ModelChat, forSide: Side): string[] {
  return msgs.map((m) => {
    const who =
      m.sender === "system"
        ? "ℹ️"
        : m.sender === forSide
          ? "Вы"
          : forSide === "client"
            ? esc(chat.profile_name)
            : clientAlias(chat.id);
    const body = m.text || `[${m.media ?? "сообщение"}]`;
    return `<b>${who}:</b> ${esc(body.slice(0, 300))}`;
  });
}

/** Pass one message to the other side, archive it and acknowledge it. */
async function relay(ctx: any, chat: ModelChat, side: Side): Promise<void> {
  const m = ctx.message;
  if (chat.status !== "open") {
    await clearActive(ctx.from.id);
    await ctx.reply(
      side === "client"
        ? "Эта переписка закрыта, сообщение не отправлено. Можно написать консьержу: просто отправьте сообщение ещё раз."
        : "Эта переписка закрыта, сообщение не отправлено.",
    );
    return;
  }
  if (side === "client") {
    const t = await chatTarget(chat.profile_id);
    if (!t.ok) {
      await clearActive(ctx.from.id);
      await ctx.reply(
        "Модель сейчас не принимает сообщения в чате, ваше сообщение не отправлено. " +
          "Напишите консьержу: просто отправьте его ещё раз, теперь оно уйдёт менеджеру.",
      );
      return;
    }
    if (chat.unanswered >= MAX_UNANSWERED) {
      await ctx.reply(
        `Вы отправили ${chat.unanswered} сообщений подряд. Дождитесь ответа, затем пишите дальше.`,
      );
      return;
    }
  }
  if (m.contact) {
    await ctx.reply(
      "Карточки контактов в чат не передаются, чтобы никто случайно не раскрыл свой номер. " +
        "Если хотите, напишите номер текстом.",
    );
    return;
  }

  const to = side === "client" ? chat.recipient_tg_id : chat.client_tg_id;
  const info = describeMessage(m);
  const firstForModel = side === "client" && !chat.last_model_at && chat.unanswered === 0;
  const head =
    `💬 <b>${esc(peerTitle(chat, side === "client" ? "model" : "client"))}</b>` +
    (firstForModel
      ? "\n<i>Новый клиент из каталога. Ответьте Reply на это сообщение или кнопкой «Ответить». " +
        "Клиент не видит ваш Telegram.</i>"
      : "");
  let kb: InlineKeyboard | undefined;
  if (side === "client") kb = modelKb(chat);
  else {
    const peerActive = await activeChat(to).catch(() => null);
    kb = clientKb(chat, peerActive?.id === chat.id);
  }

  let ok = true;
  try {
    const inline = m.text ? `${head}\n\n${esc(m.text)}` : "";
    if (m.text && inline.length <= MAX_TEXT) {
      const sent = await ctx.api.sendMessage(to, inline, {
        parse_mode: "HTML",
        reply_markup: kb,
        link_preview_options: { is_disabled: true },
      });
      await rememberChatRelay(to, sent.message_id, chat.id);
    } else {
      const h = await ctx.api.sendMessage(to, head, { parse_mode: "HTML", reply_markup: kb });
      await rememberChatRelay(to, h.message_id, chat.id);
      const copy = await ctx.api.copyMessage(to, ctx.chat.id, m.message_id, {
        protect_content: true,
      });
      await rememberChatRelay(to, copy.message_id, chat.id);
    }
  } catch (e) {
    ok = false;
    console.warn("[model-chat] delivery failed:", (e as Error).message);
  }
  await storeChatMessage({
    chatId: chat.id,
    sender: side,
    text: info.text,
    media: info.media,
    fileId: info.fileId,
    delivered: ok,
    flagged: info.text ? chatFlag(info.text) : null,
  });
  if (!ok) {
    await ctx.reply(
      side === "client"
        ? "⚠️ Сообщение не доставлено: модель сейчас недоступна в боте. Попробуйте позже или напишите консьержу (/stop, затем сообщение)."
        : "⚠️ Не доставлено: клиент остановил бота.",
    );
    return;
  }
  // The first message of a client gets a full explanation, later ones a reaction.
  if (side === "client" && firstForModel) {
    await ctx.reply(
      `✓ Сообщение передано: ${chat.profile_name}. Ответ придёт сюда. Выйти из чата: /stop`,
    );
  } else {
    await ctx.api
      .setMessageReaction(ctx.chat.id, m.message_id, [{ type: "emoji", emoji: "👍" }])
      .catch(() => {});
  }
}

async function openFromProfile(ctx: any, profileId: string): Promise<void> {
  const uid = ctx.from.id as number;
  if (!dbAvailable()) {
    await ctx.reply("Чат временно недоступен. Напишите консьержу прямо сюда.");
    return;
  }
  const t = await chatTarget(profileId);
  if (!t.ok) {
    await ctx.reply(
      t.reason === "missing"
        ? "Анкета не найдена или скрыта."
        : "Эта модель не принимает сообщения в чате. Напишите консьержу прямо сюда: менеджер поможет.",
    );
    return;
  }
  if (t.target.recipient === uid) {
    await ctx.reply("Это ваша анкета: писать самой себе нельзя. Ваши чаты: /chats");
    return;
  }
  const existing = (await chatsOf(uid, 50)).find(
    (c) => c.profile_id === profileId && c.client_tg_id === uid,
  );
  if (existing?.status === "blocked") {
    await ctx.reply("Модель завершила переписку с вами. Можно написать консьержу прямо сюда.");
    return;
  }
  if (existing?.status === "closed") {
    await ctx.reply("Эта переписка закрыта модератором. Вопросы: напишите консьержу прямо сюда.");
    return;
  }
  if (!existing && (await newChatsToday(uid)) >= MAX_NEW_CHATS_PER_DAY) {
    await ctx.reply(
      "Сегодня вы уже начали много новых чатов. Продолжите существующие (/chats) или попробуйте завтра.",
    );
    return;
  }
  const name = [ctx.from.first_name, ctx.from.last_name].filter(Boolean).join(" ");
  const { chat } = await openChat(t.target, { id: uid, name });
  await setActive(uid, chat.id);
  const history = await chatMessages(chat.id, 6);
  const lines = [
    `💬 <b>Чат с ${esc(chat.profile_name)}</b>`,
    "Пишите прямо сюда: текст, фото, голосовые. Сообщения передаются анонимно: " +
      "модель не видит ваш Telegram, а вы её, пока она сама не поделится контактами.",
    "",
    `Будьте вежливы: модель может закрыть переписку. Для безопасности переписка хранится у агентства ${chatRetentionDays()} дней и проверяется только по жалобе.`,
    "",
    "Выйти и вернуться к консьержу: /stop · Все чаты: /chats",
  ];
  if (history.length) {
    lines.push("", "<b>Последние сообщения:</b>", ...historyLines(history, chat, "client"));
  }
  await ctx.reply(lines.join("\n"), {
    parse_mode: "HTML",
    reply_markup: new InlineKeyboard()
      .text("🚪 Выйти из чата", "mc:exit")
      .text("⚠️ Пожаловаться", `mc:rep:${chat.id}`),
  });
}

async function sendChatList(ctx: any): Promise<void> {
  const uid = ctx.from.id as number;
  const rows = (await chatsOf(uid, 20)).filter((c) => c.status === "open");
  const active = await activeChat(uid);
  if (!rows.length) {
    await ctx.reply("Чатов пока нет. Откройте анкету в каталоге и нажмите «Написать модели».");
    return;
  }
  const kb = new InlineKeyboard();
  const lines = rows.map((c, i) => {
    const side = sideOf(c, uid)!;
    const title = side === "client" ? c.profile_name : peerTitle(c, "model");
    const waiting = side === "model" && c.unanswered > 0 ? ` · ждёт ответа (${c.unanswered})` : "";
    kb.text(
      `${active?.id === c.id ? "✍️ " : ""}${i + 1}. ${title}`.slice(0, 60),
      `mc:open:${c.id}`,
    ).row();
    return `${i + 1}. <b>${esc(title)}</b>${waiting}`;
  });
  if (active) kb.text("🚪 Выйти из текущего чата", "mc:exit");
  await ctx.reply(
    [
      "<b>Ваши чаты</b>",
      ...lines,
      "",
      "Нажмите на чат, чтобы писать в него. Сообщения без выбранного чата уходят консьержу.",
    ].join("\n"),
    { parse_mode: "HTML", reply_markup: kb },
  );
}

/** Admin card for a complaint: the last messages and decision buttons. */
async function reportToAdmins(ctx: any, chat: ModelChat, side: Side, webAppUrl: string) {
  const msgs = await chatMessages(chat.id, 15);
  const body = historyLines(msgs, chat, "model").join("\n").slice(-3000);
  const text = [
    `⚠️ <b>Жалоба на переписку</b> от ${side === "client" ? "клиента" : "владельца анкеты"}`,
    `Анкета: <b>${esc(chat.profile_name)}</b> · владелец <code>${chat.recipient_tg_id}</code>`,
    `Клиент: ${esc(chat.client_name || "без имени")} (${clientAlias(chat.id)}) <code>${chat.client_tg_id}</code>`,
    "",
    body || "Сообщений нет.",
  ].join("\n");
  const kb = new InlineKeyboard()
    .text("🚫 Закрыть переписку", `mc:aclose:${chat.id}`)
    .text("✓ Нарушений нет", `mc:aok:${chat.id}`);
  if (webAppUrl) kb.row().webApp("Все переписки в админке", `${webAppUrl}/admin?tab=chats`);
  for (const id of adminIds()) {
    await ctx.api
      .sendMessage(id, text, { parse_mode: "HTML", reply_markup: kb })
      .catch((e: Error) => console.warn(`[model-chat] report to ${id} failed:`, e.message));
  }
}

async function participant(ctx: any, id: string): Promise<{ chat: ModelChat; side: Side } | null> {
  const chat = await getChat(id);
  const side = chat ? sideOf(chat, ctx.from.id) : null;
  if (!chat || !side) {
    await ctx.answerCallbackQuery({ text: "Переписка не найдена." });
    return null;
  }
  return { chat, side };
}

export function registerModelChat(bot: Bot, opts: Options): void {
  // Deep link from a profile: ?start=m_<profile id>.
  bot.command("start", async (ctx, next) => {
    const m = /^m_([0-9a-f-]{36})$/i.exec(String(ctx.match ?? ""));
    if (!m || !ctx.from) return next();
    await openFromProfile(ctx, m[1].toLowerCase());
  });

  bot.command("chats", async (ctx) => {
    if (!ctx.from || !dbAvailable()) return;
    await sendChatList(ctx);
  });

  bot.command("stop", async (ctx, next) => {
    if (!ctx.from || !dbAvailable()) return next();
    if (!(await clearActive(ctx.from.id))) return next();
    await ctx.reply("Вы вышли из чата. Новые сообщения снова уходят консьержу. Все чаты: /chats");
  });

  // Messages: a Reply to a relayed message, or the person's active chat.
  bot.on("message", async (ctx: any, next) => {
    const m = ctx.message;
    const from = ctx.from;
    if (
      !from ||
      from.is_bot ||
      ctx.chat?.type !== "private" ||
      !dbAvailable() ||
      (m.text ?? "").startsWith("/") ||
      m.web_app_data ||
      m.successful_payment ||
      m.refunded_payment ||
      m.forward_origin?.type === "channel"
    )
      return next();
    try {
      let chat: ModelChat | null = null;
      const replyTo = m.reply_to_message;
      if (replyTo) chat = await chatForReply(ctx.chat.id, replyTo.message_id);
      if (chat && !sideOf(chat, from.id)) chat = null;
      if (!chat) chat = await activeChat(from.id);
      if (!chat) return next();
      const side = sideOf(chat, from.id)!;
      // A Reply to an older conversation makes it the active one.
      await setActive(from.id, chat.id);
      await relay(ctx, chat, side);
    } catch (e) {
      console.error("[model-chat] relay failed:", e);
      recordBotError(e);
      await ctx.reply("Не удалось отправить сообщение. Попробуйте ещё раз.").catch(() => {});
    }
  });

  bot.callbackQuery(/^mc:(act|open):([0-9a-f-]{36})$/, async (ctx: any) => {
    const p = await participant(ctx, ctx.match[2]);
    if (!p) return;
    if (p.chat.status !== "open") {
      return ctx.answerCallbackQuery({ text: "Эта переписка закрыта.", show_alert: true });
    }
    await setActive(ctx.from.id, p.chat.id);
    await ctx.answerCallbackQuery();
    const title = peerTitle(p.chat, p.side === "client" ? "client" : "model");
    const lines = [`✍️ Пишите: сообщения уйдут в чат <b>${esc(title)}</b>.`];
    if (ctx.match[1] === "open") {
      const history = await chatMessages(p.chat.id, 8);
      if (history.length) lines.push("", ...historyLines(history, p.chat, p.side));
    }
    lines.push("", "Выйти из чата: /stop");
    await ctx.reply(lines.join("\n"), { parse_mode: "HTML" });
  });

  bot.callbackQuery("mc:exit", async (ctx) => {
    await clearActive(ctx.from.id);
    await ctx.answerCallbackQuery({ text: "Вы вышли из чата." });
    await ctx.reply("Новые сообщения снова уходят консьержу. Все чаты: /chats");
  });

  // The owner shares her contacts with this client (after a confirmation).
  bot.callbackQuery(/^mc:share:([0-9a-f-]{36})$/, async (ctx: any) => {
    const p = await participant(ctx, ctx.match[1]);
    if (!p) return;
    if (p.side !== "model") return ctx.answerCallbackQuery({ text: "Недоступно." });
    const c = await getContacts(p.chat.profile_id);
    if (!c) {
      return ctx.answerCallbackQuery({
        text: "Контакты не указаны. Добавьте их: /my → «Контакты».",
        show_alert: true,
      });
    }
    await ctx.answerCallbackQuery();
    await ctx.reply(
      [
        `Отправить ${esc(clientAlias(p.chat.id))} ваши контакты?`,
        ...contactLines(c).map(esc),
        "",
        "После этого клиент сможет писать вам напрямую, минуя бот.",
      ].join("\n"),
      {
        reply_markup: new InlineKeyboard()
          .text("✅ Да, отправить", `mc:share2:${p.chat.id}`)
          .text("Отмена", "mc:noop"),
      },
    );
  });

  bot.callbackQuery(/^mc:share2:([0-9a-f-]{36})$/, async (ctx: any) => {
    const p = await participant(ctx, ctx.match[1]);
    if (!p || p.side !== "model") return;
    const c = await getContacts(p.chat.profile_id);
    if (!c || p.chat.status !== "open") {
      return ctx.answerCallbackQuery({ text: "Отправить нельзя.", show_alert: true });
    }
    const kb = new InlineKeyboard();
    for (const l of contactLinks(c))
      if (l.href?.startsWith("https://")) kb.url(l.label, l.href).row();
    try {
      await ctx.api.sendMessage(
        p.chat.client_tg_id,
        [
          `📇 <b>${esc(p.chat.profile_name)}</b> поделилась контактами:`,
          ...contactLines(c).map(esc),
        ].join("\n"),
        { parse_mode: "HTML", reply_markup: kb.inline_keyboard.length ? kb : undefined },
      );
    } catch {
      return ctx.answerCallbackQuery({
        text: "Не доставлено: клиент остановил бота.",
        show_alert: true,
      });
    }
    await markContactsShared(p.chat.id);
    await storeChatMessage({
      chatId: p.chat.id,
      sender: "system",
      text: "Модель отправила контакты",
    });
    await ctx.answerCallbackQuery({ text: "Контакты отправлены." });
    await ctx.editMessageText("✅ Контакты отправлены клиенту.").catch(() => {});
  });

  bot.callbackQuery("mc:noop", async (ctx) => {
    await ctx.answerCallbackQuery();
    await ctx.editMessageReplyMarkup().catch(() => {});
  });

  bot.callbackQuery(/^mc:(block|unblock):([0-9a-f-]{36})$/, async (ctx: any) => {
    const p = await participant(ctx, ctx.match[2]);
    if (!p) return;
    if (p.side !== "model") return ctx.answerCallbackQuery({ text: "Недоступно." });
    const block = ctx.match[1] === "block";
    if (p.chat.status === "closed") {
      return ctx.answerCallbackQuery({ text: "Переписка закрыта модератором." });
    }
    await setChatStatus(p.chat.id, block ? "blocked" : "open");
    await storeChatMessage({
      chatId: p.chat.id,
      sender: "system",
      text: block ? "Модель заблокировала клиента" : "Модель разблокировала клиента",
    });
    await ctx.answerCallbackQuery({
      text: block
        ? "Клиент заблокирован: он больше не сможет вам писать."
        : "Клиент разблокирован.",
      show_alert: true,
    });
    await ctx
      .editMessageReplyMarkup({
        reply_markup: block
          ? new InlineKeyboard().text("↩︎ Разблокировать", `mc:unblock:${p.chat.id}`)
          : modelKb(p.chat),
      })
      .catch(() => {});
    if (block) {
      await ctx.api
        .sendMessage(
          p.chat.client_tg_id,
          `Модель ${p.chat.profile_name} завершила переписку. Консьерж по-прежнему на связи: просто напишите сюда.`,
        )
        .catch(() => {});
    }
  });

  bot.callbackQuery(/^mc:rep:([0-9a-f-]{36})$/, async (ctx: any) => {
    const p = await participant(ctx, ctx.match[1]);
    if (!p) return;
    const fresh = await recordChatReport(p.chat.id, ctx.from.id, p.side);
    await ctx.answerCallbackQuery({
      text: fresh
        ? "Жалоба отправлена модератору. Он прочитает переписку и примет меры."
        : "Жалоба уже у модератора.",
      show_alert: true,
    });
    if (fresh) await reportToAdmins(ctx, p.chat, p.side, opts.webAppUrl);
  });

  // Admin decisions on a complaint.
  bot.callbackQuery(/^mc:(aclose|aok):([0-9a-f-]{36})$/, async (ctx: any) => {
    if (!opts.isAdmin(ctx.from.id)) return ctx.answerCallbackQuery({ text: "Недостаточно прав." });
    const chat = await getChat(ctx.match[2]);
    if (!chat) return ctx.answerCallbackQuery({ text: "Переписка уже удалена." });
    const close = ctx.match[1] === "aclose";
    await closeChatReports(chat.id);
    if (close) {
      await setChatStatus(chat.id, "closed");
      await storeChatMessage({
        chatId: chat.id,
        sender: "system",
        text: "Переписка закрыта модератором",
      });
      for (const to of [chat.client_tg_id, chat.recipient_tg_id]) {
        await ctx.api
          .sendMessage(
            to,
            `Переписка «${peerTitle(chat, to === chat.client_tg_id ? "client" : "model")}» закрыта модератором.`,
          )
          .catch(() => {});
      }
    }
    const who = ctx.from.username ? "@" + ctx.from.username : ctx.from.first_name;
    await ctx.answerCallbackQuery({ text: close ? "Переписка закрыта." : "Жалоба закрыта." });
    const base = ctx.callbackQuery.message?.text ?? "";
    await ctx
      .editMessageText(`${base}\n\n${close ? "🚫 Переписка закрыта" : "✓ Нарушений нет"} · ${who}`)
      .catch(() => {});
  });

  startChatSweep(bot);
}

let sweepTimer: ReturnType<typeof setInterval> | undefined;
let lastPurge = 0;

/** Remind owners about clients left waiting; purge old conversations daily. */
function startChatSweep(bot: Bot): void {
  if (sweepTimer || !dbAvailable()) return;
  const run = async () => {
    try {
      for (const c of await takeChatsToNudge()) {
        await bot.api
          .sendMessage(
            c.recipient_tg_id,
            `⏳ ${esc(clientAlias(c.id))} ждёт ответа по анкете <b>${esc(c.profile_name)}</b> ` +
              `больше ${NUDGE_AFTER_HOURS} ч. Ответьте, или вежливо откажите: клиенты ценят быстрый ответ.`,
            {
              parse_mode: "HTML",
              reply_markup: new InlineKeyboard().text("↩️ Ответить", `mc:open:${c.id}`),
            },
          )
          .catch(() => {});
      }
      if (Date.now() - lastPurge > 24 * 3600_000) {
        lastPurge = Date.now();
        const n = await purgeOldChats();
        if (n) console.log(`[model-chat] purged ${n} old conversations`);
      }
    } catch (e) {
      console.error("[model-chat] sweep failed:", e);
    }
  };
  setTimeout(() => void run(), 60_000).unref?.();
  sweepTimer = setInterval(() => void run(), SWEEP_MS);
  sweepTimer.unref?.();
}
