/* eslint-disable @typescript-eslint/no-explicit-any */
import { hasPerm } from "@/server/telegram-auth";
import { InlineKeyboard, type Bot } from "grammy";
import { dbAvailable } from "@/server/db";
import { webAppUrl } from "@/server/webapp-url";
import { escapeHtml as esc, guestLocale } from "@/server/inquiry";
import { chatFlag } from "@/server/listings";
import { contactLinks, contactLines } from "@/lib/contacts";
import {
  MAX_UNANSWERED,
  NUDGE_AFTER_HOURS,
  acceptChatInvite,
  activeChat,
  actorSide,
  relayForReply,
  fallbackResponders,
  TEAM,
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
  purgeOldChats,
  recordChatReport,
  rememberChatRelay,
  responders,
  setActive,
  setChatStatus,
  storeChatMessage,
  takeChatsToNudge,
  type ModelChat,
} from "@/server/model-chat";
import { describeMessage } from "./relay";
import { GUEST_CHAT_NOTICE, guestChatLocale } from "@/server/chat-client-notice";
import {
  clientKeyboard,
  modelKeyboard,
  peerTitle,
  relayHeader,
  FALLBACK_NOTE,
  openChatFor,
  appChatUrl,
  OPEN_REFUSAL_TEXT,
  type OpenRefusal,
  historyLines,
  reportChatToAdmins,
  type InlineKb,
} from "@/server/model-chat-delivery";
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

const sideOf = (chat: ModelChat, userId: number): Side | null => actorSide(chat, userId);

type Lang = "ru" | "en" | "ar";
const langOf = (ctx: any): Lang => guestLocale(ctx.from?.language_code);

/**
 * What the guest hears in the chat with a model, in their language. The
 * model's side stays in Russian: profiles are run in Russian.
 */
const T = {
  ru: {
    closed:
      "Эта переписка закрыта, сообщение не отправлено. Можно написать консьержу: просто отправьте сообщение ещё раз.",
    off:
      "Модель сейчас не принимает сообщения в чате, ваше сообщение не отправлено. " +
      "Напишите консьержу: просто отправьте его ещё раз, теперь оно уйдёт менеджеру.",
    tooMany: (n: number) =>
      `Вы отправили ${n} сообщений подряд. Дождитесь ответа, затем пишите дальше.`,
    contact:
      "Карточки контактов в чат не передаются, чтобы никто случайно не раскрыл свой номер. " +
      "Если хотите, напишите номер текстом.",
    undelivered:
      "⚠️ Сообщение не доставлено: модель сейчас недоступна в боте. Попробуйте позже или напишите консьержу (/stop, затем сообщение).",
    passed: (name: string) =>
      `✓ Сообщение передано: ${name}. Ответ придёт сюда. Выйти из чата: /stop`,
    unavailable: "Чат временно недоступен. Напишите консьержу прямо сюда.",
    refusal: OPEN_REFUSAL_TEXT,
    yourChats: " Ваши чаты: /chats",
    writeHere: " Просто напишите сюда.",
    title: (name: string) => `💬 <b>Чат с ${name}</b>`,
    intro:
      "Пишите прямо сюда: текст, фото, голосовые. Сообщения передаются анонимно: " +
      "модель не видит ваш Telegram, а вы её, пока она сама не поделится контактами.",
    rules: (days: number) =>
      `Будьте вежливы: модель может закрыть переписку. Для безопасности переписка хранится у агентства ${days} дней и проверяется только по жалобе.`,
    leave: "Выйти и вернуться к консьержу: /stop · Все чаты: /chats",
    recent: "<b>Последние сообщения:</b>",
    exitBtn: "🚪 Выйти из чата",
    reportBtn: "⚠️ Пожаловаться",
    appBtn: "💬 Открыть чат в приложении",
    none: "Чатов пока нет. Откройте анкету в каталоге и нажмите «Написать модели».",
    waiting: (n: number) => ` · ждёт ответа (${n})`,
    exitCurrent: "🚪 Выйти из текущего чата",
    allInApp: "💬 Все чаты в приложении",
    yours: "<b>Ваши чаты</b>",
    pick: "Нажмите на чат, чтобы писать в него. Сообщения без выбранного чата уходят консьержу.",
    noChats: "Чаты с моделями сейчас недоступны. Напишите консьержу прямо сюда.",
    left: "Вы вышли из чата. Новые сообщения снова уходят консьержу. Все чаты: /chats",
    leftShort: "Вы вышли из чата.",
    backToConcierge: "Новые сообщения снова уходят консьержу. Все чаты: /chats",
    notFound: "Переписка не найдена.",
    chatClosed: "Эта переписка закрыта.",
    writeTo: (title: string) => `✍️ Пишите: сообщения уйдут в чат <b>${title}</b>.`,
    exitHint: "Выйти из чата: /stop",
    reported: "Жалоба отправлена модератору. Он прочитает переписку и примет меры.",
    alreadyReported: "Жалоба уже у модератора.",
    failed: "Не удалось отправить сообщение. Попробуйте ещё раз.",
    unknownReply:
      "Ответ не отправлен: не удалось определить переписку. Откройте нужный чат через /chats или кнопку «Ответить».",
  },
  en: {
    closed:
      "This conversation is closed, your message was not sent. You can write to the concierge: just send the message again.",
    off:
      "This model is not taking chat messages right now, your message was not sent. " +
      "Send it again and it will go to the concierge instead.",
    tooMany: (n: number) =>
      `You have sent ${n} messages in a row. Please wait for a reply before writing more.`,
    contact:
      "Contact cards are not passed on, so nobody reveals a number by accident. " +
      "If you want, type the number as text.",
    undelivered:
      "⚠️ Not delivered: the model is unavailable in the bot right now. Try later or write to the concierge (/stop, then your message).",
    passed: (name: string) =>
      `✓ Message passed on to ${name}. The reply will come here. Leave the chat: /stop`,
    unavailable: "The chat is temporarily unavailable. Write to the concierge right here.",
    refusal: {
      missing: "The profile was not found or is hidden.",
      off: "This model doesn't take chat messages. Write to the concierge: a manager will help.",
      own: "This is your own profile: you can't write to yourself.",
      blocked: "The model has ended the conversation with you. You can write to the concierge.",
      closed: "A moderator has closed this conversation. Any questions: write to the concierge.",
      limit: "You have started many new chats today. Continue the existing ones or try tomorrow.",
    } satisfies Record<OpenRefusal, string>,
    yourChats: " Your chats: /chats",
    writeHere: " Just write here.",
    title: (name: string) => `💬 <b>Chat with ${name}</b>`,
    intro:
      "Write right here: text, photos, voice messages. Messages are passed on anonymously: " +
      "the model doesn't see your Telegram, and you don't see hers until she shares her contacts.",
    rules: (days: number) =>
      `Please be polite: the model can close the conversation. For safety the agency keeps it for ${days} days and reads it only after a complaint.`,
    leave: "Leave and return to the concierge: /stop · All chats: /chats",
    recent: "<b>Recent messages:</b>",
    exitBtn: "🚪 Leave the chat",
    reportBtn: "⚠️ Report",
    appBtn: "💬 Open the chat in the app",
    none: "No chats yet. Open a profile in the catalogue and tap “Message the model”.",
    waiting: (n: number) => ` · waiting for a reply (${n})`,
    exitCurrent: "🚪 Leave the current chat",
    allInApp: "💬 All chats in the app",
    yours: "<b>Your chats</b>",
    pick: "Tap a chat to write to it. Messages outside a chat go to the concierge.",
    noChats: "Model chats are unavailable right now. Write to the concierge right here.",
    left: "You left the chat. New messages go to the concierge again. All chats: /chats",
    leftShort: "You left the chat.",
    backToConcierge: "New messages go to the concierge again. All chats: /chats",
    notFound: "Conversation not found.",
    chatClosed: "This conversation is closed.",
    writeTo: (title: string) => `✍️ Write now: messages go to the chat with <b>${title}</b>.`,
    exitHint: "Leave the chat: /stop",
    reported: "Your complaint went to a moderator, who will read the conversation and act.",
    alreadyReported: "A moderator already has your complaint.",
    failed: "The message could not be sent. Please try again.",
    unknownReply:
      "Reply not sent: the conversation could not be identified. Open the correct chat from /chats or tap its Reply button.",
  },
  ar: {
    closed:
      "هذه المحادثة مغلقة ولم تُرسل رسالتك. يمكنك الكتابة إلى الكونسيرج: أرسل الرسالة مرة أخرى فقط.",
    off:
      "العارضة لا تستقبل رسائل المحادثة الآن، ولم تُرسل رسالتك. " +
      "أرسلها مرة أخرى وستصل هذه المرة إلى الكونسيرج.",
    tooMany: (n: number) => `أرسلت ${n} رسائل متتالية. انتظر الرد قبل أن تكتب المزيد.`,
    contact:
      "لا تُمرَّر بطاقات جهات الاتصال حتى لا يكشف أحد رقمه بالخطأ. إن أردت، اكتب الرقم نصًا.",
    undelivered:
      "⚠️ لم تُسلَّم الرسالة: العارضة غير متاحة في البوت الآن. حاول لاحقًا أو اكتب إلى الكونسيرج (/stop ثم رسالتك).",
    passed: (name: string) =>
      `✓ وصلت رسالتك إلى ${name}. سيصلك الرد هنا. للخروج من المحادثة: /stop`,
    unavailable: "المحادثة غير متاحة مؤقتًا. اكتب إلى الكونسيرج هنا مباشرة.",
    refusal: {
      missing: "الملف غير موجود أو مخفي.",
      off: "هذه العارضة لا تستقبل رسائل المحادثة. اكتب إلى الكونسيرج: سيساعدك المدير.",
      own: "هذا ملفك: لا يمكنك مراسلة نفسك.",
      blocked: "أنهت العارضة المحادثة معك. يمكنك الكتابة إلى الكونسيرج.",
      closed: "أغلق المشرف هذه المحادثة. لأي سؤال اكتب إلى الكونسيرج.",
      limit: "بدأت اليوم محادثات جديدة كثيرة. تابع المحادثات الحالية أو حاول غدًا.",
    } satisfies Record<OpenRefusal, string>,
    yourChats: " محادثاتك: /chats",
    writeHere: " اكتب هنا فقط.",
    title: (name: string) => `💬 <b>محادثة مع ${name}</b>`,
    intro:
      "اكتب هنا مباشرة: نصًا أو صورًا أو رسائل صوتية. تُنقل الرسائل دون كشف هويتك: " +
      "لا ترى العارضة حسابك في Telegram، ولا ترى حسابها حتى تشاركك جهات اتصالها.",
    rules: (days: number) =>
      `يُرجى التهذيب: يمكن للعارضة إغلاق المحادثة. للأمان تحتفظ الوكالة بالمحادثة ${days} يومًا ولا تُراجع إلا عند وجود شكوى.`,
    leave: "للخروج والعودة إلى الكونسيرج: /stop · كل المحادثات: /chats",
    recent: "<b>آخر الرسائل:</b>",
    exitBtn: "🚪 الخروج من المحادثة",
    reportBtn: "⚠️ إبلاغ",
    appBtn: "💬 افتح المحادثة في التطبيق",
    none: "لا توجد محادثات بعد. افتح ملفًا في الكتالوج واضغط «راسل العارضة».",
    waiting: (n: number) => ` · بانتظار الرد (${n})`,
    exitCurrent: "🚪 الخروج من المحادثة الحالية",
    allInApp: "💬 كل المحادثات في التطبيق",
    yours: "<b>محادثاتك</b>",
    pick: "اضغط على محادثة لتكتب فيها. الرسائل خارج أي محادثة تصل إلى الكونسيرج.",
    noChats: "محادثات العارضات غير متاحة الآن. اكتب إلى الكونسيرج هنا مباشرة.",
    left: "خرجت من المحادثة. الرسائل الجديدة تصل إلى الكونسيرج مجددًا. كل المحادثات: /chats",
    leftShort: "خرجت من المحادثة.",
    backToConcierge: "الرسائل الجديدة تصل إلى الكونسيرج مجددًا. كل المحادثات: /chats",
    notFound: "المحادثة غير موجودة.",
    chatClosed: "هذه المحادثة مغلقة.",
    writeTo: (title: string) => `✍️ اكتب الآن: تصل الرسائل إلى المحادثة مع <b>${title}</b>.`,
    exitHint: "للخروج من المحادثة: /stop",
    reported: "أُرسلت شكواك إلى المشرف، وسيقرأ المحادثة ويتخذ الإجراء اللازم.",
    alreadyReported: "شكواك لدى المشرف بالفعل.",
    failed: "تعذّر إرسال الرسالة. حاول مرة أخرى.",
    unknownReply:
      "لم يُرسل الرد: تعذّر تحديد المحادثة. افتح المحادثة الصحيحة من /chats أو اضغط زر الرد.",
  },
};

export const chatText = (lang: Lang) => T[lang];

const modelKb = (chat: ModelChat) => modelKeyboard(chat.id);
const clientKb = clientKeyboard;

/** Pass one message to the other side, archive it and acknowledge it. */
async function relay(ctx: any, chat: ModelChat, side: Side): Promise<void> {
  const m = ctx.message;
  // The model's side reads Russian whatever her Telegram language.
  const l = T[side === "client" ? langOf(ctx) : "ru"];
  if (chat.status !== "open") {
    await clearActive(ctx.from.id);
    await ctx.reply(
      side === "client" ? l.closed : "Эта переписка закрыта, сообщение не отправлено.",
    );
    return;
  }
  if (side === "client") {
    const t = await chatTarget(chat.profile_id);
    if (!t.ok) {
      await clearActive(ctx.from.id);
      await ctx.reply(l.off);
      return;
    }
    if (chat.unanswered >= MAX_UNANSWERED) {
      await ctx.reply(l.tooMany(chat.unanswered));
      return;
    }
  }
  if (m.contact) {
    await ctx.reply(l.contact);
    return;
  }

  const targets = side === "client" ? responders(chat) : [chat.client_tg_id];
  const info = describeMessage(m);
  const firstForModel = side === "client" && !chat.last_model_at && chat.unanswered === 0;
  let kb: InlineKb | undefined;
  if (side === "client") kb = modelKb(chat);
  else {
    const peerActive = await activeChat(chat.client_tg_id).catch(() => null);
    kb = clientKb(chat, peerActive?.id === chat.id, await guestChatLocale(chat.client_tg_id));
  }
  // A Reply to what we relay speaks for the other side of the conversation.
  const answerAs: Side = side === "client" ? "model" : "client";

  const sendTo = async (to: number, head: string): Promise<boolean> => {
    try {
      const inline = m.text ? `${head}\n\n${esc(m.text)}` : "";
      if (m.text && inline.length <= MAX_TEXT) {
        const sent = await ctx.api.sendMessage(to, inline, {
          parse_mode: "HTML",
          reply_markup: kb,
          link_preview_options: { is_disabled: true },
        });
        await rememberChatRelay(to, sent.message_id, chat.id, answerAs);
      } else {
        const h = await ctx.api.sendMessage(to, head, { parse_mode: "HTML", reply_markup: kb });
        await rememberChatRelay(to, h.message_id, chat.id, answerAs);
        const copy = await ctx.api.copyMessage(to, ctx.chat.id, m.message_id, {
          protect_content: true,
        });
        await rememberChatRelay(to, copy.message_id, chat.id, answerAs);
      }
      return true;
    } catch (e) {
      console.warn("[model-chat] delivery failed:", (e as Error).message);
      return false;
    }
  };

  let ok = false;
  for (const to of targets) if (await sendTo(to, relayHeader(chat, side, to))) ok = true;
  // The model could not be reached in the bot: the agency answers for her.
  if (!ok && side === "client" && chat.recipient_tg_id !== TEAM)
    for (const to of fallbackResponders(chat))
      if (await sendTo(to, `${relayHeader(chat, side, to)}${FALLBACK_NOTE}`)) ok = true;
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
    await ctx.reply(side === "client" ? l.undelivered : "⚠️ Не доставлено: клиент остановил бота.");
    return;
  }
  // The first message of a client gets a full explanation, later ones a reaction.
  if (side === "client" && firstForModel) {
    await ctx.reply(l.passed(chat.profile_name));
  } else {
    await ctx.api
      .setMessageReaction(ctx.chat.id, m.message_id, [{ type: "emoji", emoji: "👍" }])
      .catch(() => {});
  }
}

/** Open (or resume) the guest's anonymous chat with a profile: the deep link, browse cards. */
export async function openFromProfile(ctx: any, profileId: string): Promise<void> {
  const uid = ctx.from.id as number;
  const l = T[langOf(ctx)];
  if (!dbAvailable()) {
    await ctx.reply(l.unavailable);
    return;
  }
  const name = [ctx.from.first_name, ctx.from.last_name].filter(Boolean).join(" ");
  const opened = await openChatFor({ id: uid, name }, profileId);
  if (!opened.ok) {
    const extra =
      opened.reason === "own" ? l.yourChats : opened.reason === "missing" ? "" : l.writeHere;
    await ctx.reply(l.refusal[opened.reason] + extra);
    return;
  }
  const chat = opened.chat;
  await setActive(uid, chat.id);
  const history = await chatMessages(chat.id, 6);
  const lines = [
    l.title(esc(chat.profile_name)),
    l.intro,
    "",
    l.rules(chatRetentionDays()),
    "",
    l.leave,
  ];
  if (history.length) {
    lines.push("", l.recent, ...historyLines(history, chat, "client"));
  }
  await ctx.reply(lines.join("\n"), {
    parse_mode: "HTML",
    reply_markup: new InlineKeyboard()
      .text(l.exitBtn, "mc:exit")
      .text(l.reportBtn, `mc:rep:${chat.id}`)
      .row()
      .add(...(appChatUrl(chat.id) ? [InlineKeyboard.webApp(l.appBtn, appChatUrl(chat.id))] : [])),
  });
}

export async function sendChatList(ctx: any): Promise<void> {
  const uid = ctx.from.id as number;
  const rows = (await chatsOf(uid, 20)).filter((c) => c.status === "open");
  const active = await activeChat(uid);
  const l = T[langOf(ctx)];
  if (!rows.length) {
    await ctx.reply(l.none);
    return;
  }
  const kb = new InlineKeyboard();
  const lines = rows.map((c, i) => {
    const side = sideOf(c, uid)!;
    const title = side === "client" ? c.profile_name : peerTitle(c, "model");
    const waiting = side === "model" && c.unanswered > 0 ? l.waiting(c.unanswered) : "";
    kb.text(
      `${active?.id === c.id ? "✍️ " : ""}${i + 1}. ${title}`.slice(0, 60),
      `mc:open:${c.id}`,
    ).row();
    return `${i + 1}. <b>${esc(title)}</b>${waiting}`;
  });
  if (active) kb.text(l.exitCurrent, "mc:exit").row();
  const app = webAppUrl();
  if (app) kb.webApp(l.allInApp, `${app}/chats`);
  await ctx.reply([l.yours, ...lines, "", l.pick].join("\n"), {
    parse_mode: "HTML",
    reply_markup: kb,
  });
}

/** Admin card for a complaint: the last messages and decision buttons. */
async function reportToAdmins(_ctx: unknown, chat: ModelChat, side: Side, _url: string) {
  await reportChatToAdmins(chat, side);
}

async function participant(ctx: any, id: string): Promise<{ chat: ModelChat; side: Side } | null> {
  const chat = await getChat(id);
  const side = chat ? sideOf(chat, ctx.from.id) : null;
  if (!chat || !side) {
    await ctx.answerCallbackQuery({ text: T[langOf(ctx)].notFound });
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

  // Invite from the admin: ?start=mi_<token> binds this account to a profile,
  // so the model answers its chat herself instead of the agency team.
  bot.command("start", async (ctx, next) => {
    const m = /^mi_([A-Za-z0-9_-]{8,40})$/.exec(String(ctx.match ?? ""));
    if (!m || !ctx.from) return next();
    if (!dbAvailable()) return ctx.reply("Сейчас недоступно, попробуйте позже.");
    const p = await acceptChatInvite(m[1], ctx.from.id);
    if (!p) {
      await ctx.reply("Ссылка уже использована или устарела. Попросите менеджера прислать новую.");
      return;
    }
    await ctx.reply(
      [
        `✅ Готово: сообщения клиентов по анкете <b>${esc(p.name)}</b> теперь приходят вам сюда.`,
        "",
        "Клиенты пишут анонимно и не видят ваш Telegram, вы не видите их. " +
          "Отвечайте Reply на сообщение или кнопкой «Ответить». Под каждым сообщением есть кнопки " +
          "«Мои контакты» (отправить клиенту ваши контакты), «Заблокировать» и «Жалоба».",
        "",
        "Все переписки: /chats",
        "",
        "🤖 Теперь у вас есть агент: он сам отвечает на запросы, которые не подходят под ваши дни " +
          "и формат, а подходящие спрашивает у вас одной кнопкой. Настроить: /agent",
      ].join("\n"),
      { parse_mode: "HTML" },
    );
  });

  bot.command("chats", async (ctx) => {
    if (!ctx.from) return;
    if (!dbAvailable()) return void (await ctx.reply(T[langOf(ctx)].noChats));
    await sendChatList(ctx);
  });

  bot.command("stop", async (ctx, next) => {
    if (!ctx.from || !dbAvailable()) return next();
    if (!(await clearActive(ctx.from.id))) return next();
    await ctx.reply(T[langOf(ctx)].left);
  });

  // Messages: a Reply to a relayed message, or the person's active chat.
  bot.on("message", async (ctx: any, next) => {
    const m = ctx.message;
    const from = ctx.from;
    if (
      !from ||
      from.is_bot ||
      ctx.chat?.type !== "private" ||
      (m.text ?? "").startsWith("/") ||
      m.web_app_data ||
      m.successful_payment ||
      m.refunded_payment ||
      m.forward_origin?.type === "channel"
    )
      return next();
    const replyTo = m.reply_to_message;
    // Text deliveries from model chat always have the bot's relay header.
    // A header only blocks fallback; it never confers access or selects a chat.
    const modelReply = replyTo?.from?.id === ctx.me.id && replyTo.text?.startsWith("💬 ");
    const refuseReply = () => ctx.reply(T[langOf(ctx)].unknownReply);
    try {
      if (!dbAvailable()) return modelReply ? await refuseReply() : next();
      let chat: ModelChat | null = null;
      let side: Side | null = null;
      if (replyTo) {
        const r = await relayForReply(ctx.chat.id, replyTo.message_id);
        // A Reply answers for the side the message was relayed to, when this
        // person may speak for it (an admin checking their own agency profile
        // answers as the profile, not as the client they also are).
        const own = r ? sideOf(r.chat, from.id) : null;
        const relayed =
          r?.side === "model" && actorSide({ ...r.chat, client_tg_id: -1 }, from.id) === "model"
            ? "model"
            : r?.side === "client" && r.chat.client_tg_id === from.id
              ? "client"
              : null;
        if (r && (relayed || own)) {
          chat = r.chat;
          side = relayed ?? own;
        } else if (r || modelReply) {
          // A quoted conversation must never fall through to a different active chat.
          await refuseReply();
          return;
        }
      }
      if (!chat) {
        chat = await activeChat(from.id);
        side = chat ? sideOf(chat, from.id) : null;
      }
      if (!chat || !side) return next();
      // A Reply to an older conversation makes it the active one.
      await setActive(from.id, chat.id);
      await relay(ctx, chat, side);
    } catch (e) {
      console.error("[model-chat] relay failed:", e);
      recordBotError(e);
      await ctx.reply(T[langOf(ctx)].failed).catch(() => {});
    }
  });

  bot.callbackQuery(/^mc:(act|open):([0-9a-f-]{36})$/, async (ctx: any) => {
    const p = await participant(ctx, ctx.match[2]);
    if (!p) return;
    const l = T[p.side === "client" ? langOf(ctx) : "ru"];
    if (p.chat.status !== "open") {
      return ctx.answerCallbackQuery({ text: l.chatClosed, show_alert: true });
    }
    await setActive(ctx.from.id, p.chat.id);
    await ctx.answerCallbackQuery();
    const title = peerTitle(p.chat, p.side === "client" ? "client" : "model");
    const lines = [l.writeTo(esc(title))];
    if (ctx.match[1] === "open") {
      const history = await chatMessages(p.chat.id, 8);
      if (history.length) lines.push("", ...historyLines(history, p.chat, p.side));
    }
    lines.push("", l.exitHint);
    await ctx.reply(lines.join("\n"), { parse_mode: "HTML" });
  });

  bot.callbackQuery("mc:exit", async (ctx) => {
    const l = T[langOf(ctx)];
    await clearActive(ctx.from.id);
    await ctx.answerCallbackQuery({ text: l.leftShort });
    await ctx.reply(l.backToConcierge);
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
    if (!p) return;
    if (p.side !== "model") return ctx.answerCallbackQuery({ text: "Недоступно." });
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
          esc(
            GUEST_CHAT_NOTICE[await guestChatLocale(p.chat.client_tg_id)].contacts(
              p.chat.profile_name,
            ),
          ),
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
      text: ["Модель поделилась контактами:", ...contactLines(c)].join("\n"),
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
    // A second tap on an old card (or after blocking in the app) changes
    // nothing: no repeated note and no second "conversation ended" to the guest.
    const already = p.chat.status === (block ? "blocked" : "open");
    if (!already) await setChatStatus(p.chat.id, block ? "blocked" : "open");
    if (!already)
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
    if (block && !already) {
      await ctx.api
        .sendMessage(
          p.chat.client_tg_id,
          GUEST_CHAT_NOTICE[await guestChatLocale(p.chat.client_tg_id)].blocked(
            p.chat.profile_name,
          ),
        )
        .catch(() => {});
    }
  });

  bot.callbackQuery(/^mc:rep:([0-9a-f-]{36})$/, async (ctx: any) => {
    const p = await participant(ctx, ctx.match[1]);
    if (!p) return;
    const fresh = await recordChatReport(p.chat.id, ctx.from.id, p.side);
    const l = T[p.side === "client" ? langOf(ctx) : "ru"];
    await ctx.answerCallbackQuery({
      text: fresh ? l.reported : l.alreadyReported,
      show_alert: true,
    });
    if (fresh) await reportToAdmins(ctx, p.chat, p.side, opts.webAppUrl);
  });

  // Admin decisions on a complaint.
  bot.callbackQuery(/^mc:(aclose|aok):([0-9a-f-]{36})$/, async (ctx: any) => {
    // The complaint card went to "leads" holders; an old copy must not keep
    // working after the right is taken away.
    if (!opts.isAdmin(ctx.from.id) || !hasPerm(ctx.from.id, "leads"))
      return ctx.answerCallbackQuery({ text: "Недостаточно прав." });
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
      const notify = [chat.client_tg_id, ...(chat.recipient_tg_id ? [chat.recipient_tg_id] : [])];
      for (const to of notify) {
        await ctx.api
          .sendMessage(
            to,
            to === chat.client_tg_id
              ? GUEST_CHAT_NOTICE[await guestChatLocale(to)].closed(chat.profile_name)
              : `Переписка «${peerTitle(chat, "model")}» закрыта модератором.`,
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
        for (const to of responders(c))
          await bot.api
            .sendMessage(
              to,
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
