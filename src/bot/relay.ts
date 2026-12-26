/* eslint-disable @typescript-eslint/no-explicit-any */
import { randomBytes } from "node:crypto";
import { InlineKeyboard, type Bot } from "grammy";
import { cityName } from "@/lib/cities";
import { adminIdsWith } from "@/server/telegram-auth";
import { dbAvailable, getSettings, leadClientId, setSetting } from "@/server/db";
import { escapeHtml as esc, guestBlockedAlert } from "@/server/inquiry";
import { withDistributedJobLock } from "@/server/distributed-job-lock";
import { leadGuestBlockedAt } from "@/server/guest-reach";
import { logReplyDelivery } from "@/server/bot-reachability";
import { deliverToGuest, viaOtherBot, withGuestDeliveryBudget } from "./guest-delivery";
import { deliveryFailureOf, deliveryFailureText } from "@/lib/bot-reachability";
import {
  ackedRecently,
  allowDirect,
  clientBrief,
  clientForRelay,
  logBotMessage,
  relayedIncoming,
  rememberRelay,
  storeMessage,
} from "@/server/dialogs";
import { markRead, replyContext } from "@/server/dialogs";
import { fillTemplate } from "@/lib/reply-templates";
import { answeringNow, captureAnsweringClear, markAnswering } from "@/server/answering";
import { llmAvailable } from "@/server/llm";
import { suggestReplies, translateText } from "@/server/concierge-ai";
import { storedGuestLang } from "./guest-lang";
import { receptionPlan, runReception } from "./ai-reception";
import { answerTimingLine } from "@/server/request-receipt";
import {
  CHOICE_RE,
  choiceReceipt,
  claimChoiceReceipt,
  choiceText,
  moveChoices,
  replyKeyboardFor,
} from "./client-choices";
import {
  DEFAULT_TEMPLATES,
  parseTemplates,
  TEMPLATES_KEY,
  telegramIdentityKey,
  takeDueTasks,
  upsertTelegramClient,
  type DueTask,
} from "@/server/crm";
import { reportError } from "@/server/alerts";
import {
  buildConciergeControlTower,
  type ConciergeControlTowerResult,
} from "@/server/concierge-control-tower";
import { asSendError, retryInBackground, SendError } from "@/server/send-retry";
import {
  BoundedAsyncQueue,
  QueueClosedError,
  QueueFullError,
  type QueueMetrics,
  withTimeout,
} from "./relay-queue";
import {
  assignManager,
  createDateTasks,
  createRevisitTasks,
  isOffHours,
  loadCrmSettings,
  managerName,
  offHoursText,
  recentMessages,
  takeOverdueConversations,
  touchAdmin,
  unreadInbox,
} from "@/server/crm-plus";

// Client ⇄ manager conversation through the bot. A guest writes to the bot,
// every admin gets the message with a header saying who it is from, and an
// admin answers simply by replying to it: the bot copies the answer to the
// guest. Nobody is handed a personal contact until a manager taps "Allow a
// private chat". Everything is stored in the dialog archive (see dialogs.ts).

type RelayOptions = {
  isAdmin: (id?: number) => boolean;
  /** Reading and answering guests needs the "leads" right, as in the panel. */
  canAnswer: (id?: number) => boolean | Promise<boolean>;
  webAppUrl: string;
  /** Text labels owned by reply keyboards; they are controls, not guest messages. */
  controlTexts?: readonly string[];
};

export type RelayMessageGuardInput = {
  text?: string;
  caption?: string;
  photo?: unknown;
  video?: unknown;
  voice?: unknown;
  video_note?: unknown;
  audio?: unknown;
  document?: unknown;
  sticker?: unknown;
  animation?: unknown;
  location?: unknown;
  venue?: unknown;
  contact?: unknown;
  poll?: unknown;
  dice?: unknown;
  web_app_data?: unknown;
  successful_payment?: unknown;
  refunded_payment?: unknown;
  forward_origin?: { type?: string };
  [key: string]: unknown;
};

export type RelayUpdateGuardInput = {
  message?: RelayMessageGuardInput;
  callback_query?: unknown;
};

/**
 * Keep the relay boundary explicit. Telegram inline buttons arrive as
 * callback_query updates and never enter this message predicate; reply
 * keyboard labels need an exact text check because Telegram sends them back
 * as ordinary messages. A positive content list keeps service messages
 * (payments, joins, pins, web app data, etc.) out even when Telegram adds a
 * new message field later.
 */
export function isRelayableGuestMessage(
  message: RelayMessageGuardInput,
  from: { id?: number; is_bot?: boolean } | undefined,
  chatType: string | undefined,
  opts: Pick<RelayOptions, "isAdmin" | "controlTexts">,
): boolean {
  if (!from || from.is_bot || chatType !== "private" || opts.isAdmin(from.id)) return false;
  const text = message.text ?? message.caption ?? "";
  if (text.trimStart().startsWith("/")) return false;
  if (opts.controlTexts?.some((label) => label.trim() === text.trim())) return false;
  const contentFields = [
    "text",
    "photo",
    "video",
    "voice",
    "video_note",
    "audio",
    "document",
    "sticker",
    "animation",
    "location",
    "venue",
    "contact",
    "poll",
    "dice",
  ] as const;
  return contentFields.some((field) => message[field] !== undefined);
}

/** Inline callbacks are a separate Telegram update family, never relay input. */
export function isRelayableGuestUpdate(
  update: RelayUpdateGuardInput,
  from: { id?: number; is_bot?: boolean } | undefined,
  chatType: string | undefined,
  opts: Pick<RelayOptions, "isAdmin" | "controlTexts">,
): boolean {
  if (update.callback_query || !update.message) return false;
  return isRelayableGuestMessage(update.message, from, chatType, opts);
}
type SmartSearchCard = { text: string; catalogUrl: string | null; openLabel: string };

function botLocale(languageCode?: string): "ru" | "en" | "ar" {
  const language = (languageCode ?? "ru").toLowerCase();
  return language.startsWith("ar") ? "ar" : language.startsWith("ru") ? "ru" : "en";
}

function catalogUrlForSmartResult(
  webAppUrl: string,
  result: ConciergeControlTowerResult,
): string | null {
  const filters = result.filters;
  // Do not create a link that silently drops a requested constraint. The
  // catalogue URL currently represents one city, language, date, travel and
  // availability; age, multi-city and unresolved terms need a manager/app
  // review instead.
  if (
    !webAppUrl ||
    filters.citySlugs.length > 1 ||
    filters.age ||
    result.unresolved.length > 0 ||
    (result.status !== "ready" && result.status !== "manager_review") ||
    !["profile_search", "availability_check"].includes(filters.requestType)
  ) {
    return null;
  }
  try {
    const url = new URL("/profiles", webAppUrl);
    if (filters.citySlugs[0]) url.searchParams.set("city", filters.citySlugs[0]);
    if (filters.languages.length === 1) url.searchParams.set("speaks", filters.languages[0]);
    const period = filters.period;
    if (period && period.from === period.to) url.searchParams.set("date", period.from);
    if (filters.availability) url.searchParams.set("avail", filters.availability);
    return url.toString();
  } catch {
    return null;
  }
}

/**
 * Deterministic, inventory-safe feedback for a guest's free-text bot query.
 * It is intentionally pure so the bot and Mini App can share the same
 * explainable contract without adding a slow model call to Telegram updates.
 */
export function smartSearchCard(
  query: string,
  languageCode: string | undefined,
  webAppUrl: string,
  referenceDate = new Date(),
): SmartSearchCard | null {
  if (query.trim().length < 3) return null;
  const locale = botLocale(languageCode);
  const result = buildConciergeControlTower(query, { locale, referenceDate });
  if (result.filters.requestType === "general") return null;
  const facts: string[] = [];
  if (result.filters.citySlugs.length) {
    facts.push(
      locale === "ru"
        ? `город: ${result.filters.citySlugs.map((slug) => cityName(slug, locale)).join(", ")}`
        : locale === "ar"
          ? `المدينة: ${result.filters.citySlugs.map((slug) => cityName(slug, locale)).join(", ")}`
          : `city: ${result.filters.citySlugs.map((slug) => cityName(slug, locale)).join(", ")}`,
    );
  }
  if (result.filters.age) {
    const age =
      result.filters.age.min === result.filters.age.max
        ? String(result.filters.age.min)
        : `${result.filters.age.min}–${result.filters.age.max}`;
    facts.push(
      locale === "ru" ? `возраст: ${age}` : locale === "ar" ? `العمر: ${age}` : `age: ${age}`,
    );
  }
  if (result.filters.languages.length) {
    facts.push(
      locale === "ru"
        ? `язык: ${result.filters.languages.join(", ")}`
        : locale === "ar"
          ? `اللغة: ${result.filters.languages.join(", ")}`
          : `language: ${result.filters.languages.join(", ")}`,
    );
  }
  if (result.filters.period) {
    facts.push(
      locale === "ru"
        ? `период: ${result.filters.period.from}${result.filters.period.to === result.filters.period.from ? "" : `–${result.filters.period.to}`}`
        : locale === "ar"
          ? `الفترة: ${result.filters.period.from}${result.filters.period.to === result.filters.period.from ? "" : `–${result.filters.period.to}`}`
          : `period: ${result.filters.period.from}${result.filters.period.to === result.filters.period.from ? "" : `–${result.filters.period.to}`}`,
    );
  }
  if (!facts.length && !result.unresolved.length) return null;
  const openLabel =
    locale === "ru" ? "Открыть каталог" : locale === "ar" ? "افتح الكتالوج" : "Open catalogue";
  const heading =
    result.status === "ready"
      ? locale === "ru"
        ? "🧭 Понял запрос"
        : locale === "ar"
          ? "🧭 فهمت طلبك"
          : "🧭 I understood the request"
      : locale === "ru"
        ? "🧭 Выделил параметры"
        : locale === "ar"
          ? "🧭 استخرجت المعايير"
          : "🧭 I extracted the parameters";
  const note =
    locale === "ru"
      ? "Это разбор запроса, не обещание наличия. Менеджер получил ваше сообщение и подтвердит детали."
      : locale === "ar"
        ? "هذا تحليل للطلب وليس ضمانًا للتوفر. استلم المدير رسالتك وسيؤكد التفاصيل."
        : "This is query parsing, not a promise of availability. The concierge received your message and will confirm details.";
  return {
    text: `<b>${heading}</b>\n${facts.map((fact) => `• ${fact}`).join("\n")}${result.unresolved.length ? `\n\n${esc(result.unresolved.join(", "))}` : ""}\n\n<i>${note}</i>`,
    catalogUrl: catalogUrlForSmartResult(webAppUrl, result),
    openLabel,
  };
}

/** Text, media kind and file id of a message (for the archive). */
export function describeMessage(m: any): {
  text: string;
  media: string | null;
  fileId: string | null;
} {
  const text = m.text ?? m.caption ?? "";
  if (m.photo?.length) return { text, media: "фото", fileId: m.photo[m.photo.length - 1].file_id };
  if (m.video) return { text, media: "видео", fileId: m.video.file_id };
  if (m.voice) return { text, media: "голосовое", fileId: m.voice.file_id };
  if (m.video_note) return { text, media: "видеосообщение", fileId: m.video_note.file_id };
  if (m.audio) return { text, media: "аудио", fileId: m.audio.file_id };
  if (m.document)
    return { text, media: `файл ${m.document.file_name ?? ""}`.trim(), fileId: m.document.file_id };
  if (m.sticker) return { text: m.sticker.emoji ?? "", media: "стикер", fileId: m.sticker.file_id };
  if (m.animation) return { text, media: "GIF", fileId: m.animation.file_id };
  if (m.location)
    return {
      text: `${m.location.latitude}, ${m.location.longitude}`,
      media: "геопозиция",
      fileId: null,
    };
  if (m.contact)
    return {
      text: [m.contact.first_name, m.contact.last_name, m.contact.phone_number]
        .filter(Boolean)
        .join(" "),
      media: "контакт",
      fileId: null,
    };
  return { text, media: text ? null : "сообщение", fileId: null };
}

const ACK = {
  ru: "✦ Сообщение передано консьержу. Ответ придёт сюда, в этот чат.",
  en: "✦ Your message has been passed to the concierge. The reply will arrive here, in this chat.",
  ar: "✦ تم تسليم رسالتك إلى الكونسيرج. سيصلك الرد هنا، في هذه المحادثة.",
};

/** The automatic "message received" reply in the guest's language. */
export function ackText(languageCode?: string): string {
  const l = (languageCode || "ru").toLowerCase();
  if (l.startsWith("ru")) return ACK.ru;
  return l.startsWith("ar") ? ACK.ar : ACK.en;
}

/** Telegram's limit for one text message (after entity parsing). */
const MAX_TEXT = 4096;

const TELEGRAM_CALL_TIMEOUT_MS = 4_000;
const PROGRESS_TIMEOUT_MS = 900;
const relayWork = new BoundedAsyncQueue(4, 256, "relay-work");
const relayDelivery = new BoundedAsyncQueue(8, 512, "relay-delivery");
let lastMetricsLogAt = 0;

export type RelayMetrics = {
  capturedAt: string;
  work: QueueMetrics;
  delivery: QueueMetrics;
};

/** Structured snapshots are intentionally log-only; they do not enter the analytics dashboard. */
export function getRelayMetrics(): RelayMetrics {
  return {
    capturedAt: new Date().toISOString(),
    work: relayWork.metrics,
    delivery: relayDelivery.metrics,
  };
}

function logRelayMetrics(reason: string, force = false): void {
  const now = Date.now();
  if (!force && now - lastMetricsLogAt < 30_000) return;
  lastMetricsLogAt = now;
  console.log("[relay.metrics]", JSON.stringify({ reason, ...getRelayMetrics() }));
}

const PROGRESS = {
  ru: "⌛ Сообщение принято. Передаю консьержу…",
  en: "⌛ Message received. Connecting you to the concierge…",
  ar: "⌛ تم استلام رسالتك. جارٍ توصيلك بالكونسيرج…",
} as const;

function progressText(languageCode?: string): string {
  return PROGRESS[botLocale(languageCode)];
}

/**
 * What the guest reads when their message hit a snag on our side. It used to
 * be Russian for everyone and mentioned the managers' "inbox".
 */
export const RELAY_TROUBLE = {
  ru: {
    notStored: "⚠️ Не удалось принять сообщение. Отправьте его ещё раз через минуту.",
    delayed: "⌛ Сообщение сохранено. Консьерж увидит его в ближайшее время.",
    slow: "⌛ Сообщение сохранено, но передача консьержу задерживается. Он увидит его и ответит здесь.",
  },
  en: {
    notStored: "⚠️ We couldn't take your message. Please send it again in a minute.",
    delayed: "⌛ Your message is saved. The concierge will see it shortly.",
    slow: "⌛ Your message is saved, but passing it to the concierge is taking longer. They will see it and reply here.",
  },
  ar: {
    notStored: "⚠️ تعذّر استلام رسالتك. أرسلها مرة أخرى بعد دقيقة.",
    delayed: "⌛ تم حفظ رسالتك. سيراها الكونسيرج قريبًا.",
    slow: "⌛ تم حفظ رسالتك، لكن تسليمها إلى الكونسيرج يتأخر. سيراها ويرد هنا.",
  },
} as const;

type ApiTask = () => Promise<void>;
type RelayDeliveryLabel =
  | "progress update"
  | "manager reply notice"
  | "guest relay"
  | "guest acknowledgement"
  | "smart search feedback"
  | "guest choice"
  | "guest edit"
  | "take notice";

function queuedDeliveryFailure(error: unknown): string {
  if (error instanceof QueueClosedError) return "queue_closed";
  if (error instanceof QueueFullError) return "queue_full";
  return relayFailureCategory(error);
}

/**
 * Queue a Telegram side effect. A transient API failure is retried by the
 * existing bounded retry scheduler, while the update handler stays free to
 * acknowledge new Telegram updates immediately.
 */
function enqueueDelivery(label: RelayDeliveryLabel, task: ApiTask): void {
  const run = (): Promise<void> =>
    relayDelivery.enqueue(task).catch((error) => {
      if (error instanceof QueueClosedError) {
        logRelayMetrics("delivery-closed", true);
        throw error;
      }
      const firstError = asSendError(error);
      const scheduled = retryInBackground(run, firstError, (last) =>
        console.error(`[relay] ${label} delivery abandoned:`, queuedDeliveryFailure(last)),
      );
      if (!scheduled) throw firstError;
    });
  logRelayMetrics("delivery-enqueue");
  void run().catch((error) =>
    console.error(`[relay] ${label} delivery failed:`, queuedDeliveryFailure(error)),
  );
}

/** Stop accepting relay work, then drain accepted work before DB shutdown. */
export async function closeRelayQueues(timeoutMs = 8_000): Promise<void> {
  logRelayMetrics("shutdown-start", true);
  const deadline = Date.now() + timeoutMs;
  await relayWork.close({ timeoutMs });
  await relayDelivery.close({ timeoutMs: Math.max(0, deadline - Date.now()) });
  logRelayMetrics("shutdown-complete", true);
}

async function sendProgress(ctx: any, languageCode?: string): Promise<any | null> {
  try {
    return await withTimeout(
      ctx.reply(progressText(languageCode), { disable_web_page_preview: true }),
      PROGRESS_TIMEOUT_MS,
      "progress reply",
    );
  } catch (error) {
    console.warn("[relay] progress reply failed:", relayFailureCategory(error));
    return null;
  }
}

function editProgress(ctx: any, message: any, text: string): void {
  if (!ctx.chat?.id) return;
  // The progress line never arrived (slow Telegram): say it in a new message.
  if (!message?.message_id) {
    void ctx.reply(text).catch((e: Error) => console.warn("[relay] notice failed:", e.message));
    return;
  }
  enqueueDelivery("progress update", async () => {
    await withTimeout(
      ctx.api.editMessageText(ctx.chat.id, message.message_id, text),
      TELEGRAM_CALL_TIMEOUT_MS,
      "progress update",
    );
  });
}

/**
 * The last messages of a conversation for the admin's inbox card, oldest
 * first, dropping the oldest ones until the whole card fits in one message.
 */
export function fitConversation(parts: string[], budget: number): string {
  const kept = [...parts];
  while (kept.length > 1 && kept.join("\n\n").length > budget) kept.shift();
  return kept.join("\n\n");
}

/**
 * A manager's reply with a plain link to the site opened it in the browser,
 * where the guest is not signed in. The first such link gets a button that
 * opens the same page inside Telegram, signed in.
 */
export function managerLinkKeyboard(
  message: { text?: string; caption?: string },
  webAppUrl: string,
): InlineKeyboard | undefined {
  if (!webAppUrl.startsWith("https://")) return undefined;
  const origin = new URL(webAppUrl).origin;
  for (const raw of (message.text ?? message.caption ?? "").match(/https:\/\/[^\s<>"')]+/g) ?? []) {
    try {
      const url = new URL(raw.replace(/[.,;:!?]+$/, ""));
      if (url.origin !== origin) continue;
      const label = /^\/profiles\/[0-9a-f-]{36}/i.test(url.pathname)
        ? "✦ Открыть анкету · Open"
        : "✦ Открыть в приложении · Open";
      return new InlineKeyboard().webApp(label, url.toString());
    } catch {
      // Not a URL after all: look at the next one.
    }
  }
  return undefined;
}

function adminKeyboard(clientId: string, webAppUrl: string, directAllowed: boolean) {
  // Answering is the everyday action, so it comes first: one tap opens the
  // reply field (no swipe-to-reply needed), another sends a saved phrase.
  const kb = new InlineKeyboard()
    .text("✍️ Ответить", `dlg:reply:${clientId}`)
    .text("⚡ Быстрый ответ", `qr:l:${clientId}`)
    .row();
  kb.text("🙋 Взять себе", `dlg:take:${clientId}`);
  // AI help only when a provider is configured (src/server/llm.ts).
  if (llmAvailable())
    kb.row().text("💡 Подсказать", `ai:sg:${clientId}`).text("🌐 Перевести", `ai:tr:${clientId}`);
  if (webAppUrl) kb.webApp("Карточка клиента", `${webAppUrl}/admin?client=${clientId}`);
  if (!directAllowed) kb.row().text("Разрешить личный диалог", `dlg:allow:${clientId}`);
  return kb;
}

/** The guest's one-tap answers (not a link button) are on this keyboard. */
function isChoices(kb: InlineKeyboard | undefined): boolean {
  return !!kb?.inline_keyboard
    .flat()
    .some((b: any) => String(b.callback_data ?? "").startsWith("cc:"));
}

/** Display exactly what was attached, only after Telegram accepted the message. */
function attachedButtons(kb: InlineKeyboard | undefined): string {
  const labels =
    kb?.inline_keyboard
      .flat()
      .map((b) => b.text)
      .filter(Boolean) ?? [];
  return labels.length ? "Кнопки под сообщением: " + labels.join(" · ") : "";
}

/** "@login" or the first name: how other managers see who answered. */
function managerLabel(from: { username?: string; first_name?: string }): string {
  return from.username ? `@${from.username}` : from.first_name || "менеджер";
}

/** The saved quick replies (edited in the admin app, «Клиенты → Шаблоны»). */
export async function loadQuickReplies(): Promise<string[]> {
  const raw = (await getSettings())[TEMPLATES_KEY];
  return raw === undefined ? DEFAULT_TEMPLATES : parseTemplates(raw);
}

/** Most phrases the bot shows as buttons (the admin app keeps up to 50). */
const QUICK_REPLY_MAX = 20;
const QUICK_REPLY_PREVIEW_TTL_MS = 15 * 60 * 1000;
const MAX_QUICK_REPLY_PREVIEWS_PER_BOT = 1024;

/** Prompt message id → admin who is typing a new quick reply. */
const quickReplyPrompts = new Map<string, number>();

/** Client id → the AI reply suggestions last shown, so a tap can send one. */
const AI_PREVIEW_TTL_MS = 15 * 60 * 1000;
const MAX_AI_PREVIEWS_PER_BOT = 1024;

async function saveQuickReplies(list: string[]): Promise<void> {
  await setSetting(TEMPLATES_KEY, JSON.stringify(list.slice(0, 50)));
}

/** The «⚡ Быстрые ответы» screen of the admin menu: every phrase, delete, add. */
export function quickReplyEditor(list: string[]): { text: string; kb: InlineKeyboard } {
  const kb = new InlineKeyboard();
  list
    .slice(0, QUICK_REPLY_MAX)
    .forEach((t, i) => kb.text(`🗑 ${quickReplyLabel(t, i)}`, `qr:del:${i}`).row());
  kb.text("➕ Добавить фразу", "qr:add").row().text("« Меню", "m:home");
  const body = list.length
    ? list
        .slice(0, QUICK_REPLY_MAX)
        .map((t, i) => `<b>${i + 1}.</b> ${esc(t.slice(0, 300))}`)
        .join("\n\n")
    : "<i>Фраз пока нет.</i>";
  return {
    text:
      "⚡ <b>Быстрые ответы</b>\nЭти фразы появляются под сообщением клиента по кнопке «⚡ Быстрый ответ».\n\n" +
      body +
      "\n\n<i>Нажмите 🗑, чтобы удалить фразу, или «➕ Добавить фразу».</i>",
    kb,
  };
}

/** A template's button: its first line, short enough for a phone screen. */
export function quickReplyLabel(text: string, index: number): string {
  const line = text.split("\n")[0].trim();
  const short = line.length > 40 ? `${line.slice(0, 39).trimEnd()}…` : line;
  return `${index + 1}. ${short}`;
}

/** Other managers see that someone answered, so nobody answers twice. */
function notifyOtherManagers(
  api: any,
  fromId: number,
  who: string,
  clientName: string,
  text: string,
): void {
  for (const id of adminIdsWith("leads")) {
    if (id === fromId) continue;
    enqueueDelivery("manager reply notice", async () => {
      await withTimeout(
        api.sendMessage(
          id,
          `↪️ ${esc(who)} ответил(а) клиенту <b>${esc(clientName)}</b>:\n${esc(text)}`,
          { parse_mode: "HTML" },
        ),
        TELEGRAM_CALL_TIMEOUT_MS,
        "manager reply notice",
      );
    });
  }
}

export function registerRelay(bot: Bot, opts: RelayOptions): void {
  // A button refers to the exact preview shown to its manager, not to
  // whichever suggestion was generated most recently for the same guest.
  const aiPreviews = new Map<
    string,
    {
      managerId: number;
      clientId: string;
      expiresAt: number;
      replies: readonly string[];
    }
  >();
  // Separate from AI previews, bound to this bot and the manager who saw it.
  const quickReplyPreviews = new Map<
    string,
    { managerId: number; clientId: string; expiresAt: number; replies: readonly string[] }
  >();
  // «⚡ Быстрые ответы» in the admin menu: the phrase list, delete and add.
  bot.callbackQuery("qr:menu", async (ctx: any) => {
    if (!(await opts.canAnswer(ctx.from?.id)))
      return ctx.answerCallbackQuery({ text: "Недостаточно прав." });
    if (!dbAvailable()) return ctx.answerCallbackQuery({ text: "База данных не подключена." });
    await ctx.answerCallbackQuery();
    const screen = quickReplyEditor(await loadQuickReplies());
    await ctx
      .editMessageText(screen.text, { parse_mode: "HTML", reply_markup: screen.kb })
      .catch(() => ctx.reply(screen.text, { parse_mode: "HTML", reply_markup: screen.kb }));
  });

  bot.callbackQuery(/^qr:del:(\d{1,2})$/, async (ctx: any) => {
    if (!(await opts.canAnswer(ctx.from?.id)))
      return ctx.answerCallbackQuery({ text: "Недостаточно прав." });
    const list = await loadQuickReplies();
    const i = Number(ctx.match[1]);
    if (!list[i]) return ctx.answerCallbackQuery({ text: "Фраза уже удалена." });
    const next = list.filter((_, j) => j !== i);
    await saveQuickReplies(next);
    await ctx.answerCallbackQuery({ text: "Фраза удалена." });
    const screen = quickReplyEditor(next);
    await ctx
      .editMessageText(screen.text, { parse_mode: "HTML", reply_markup: screen.kb })
      .catch(() => {});
  });

  bot.callbackQuery("qr:add", async (ctx: any) => {
    if (!(await opts.canAnswer(ctx.from?.id)))
      return ctx.answerCallbackQuery({ text: "Недостаточно прав." });
    await ctx.answerCallbackQuery();
    const sent = await ctx.reply(
      "➕ Напишите новую фразу одним сообщением. Её можно будет отправить клиенту одним нажатием.\n\n" +
        "Подставляются сами: {имя} {анкета} {город} {дата} {цена} {бренд}. Часть в [квадратных скобках] " +
        "пропадает, если данных нет: «Здравствуйте[, {имя}]!»",
      { reply_markup: { force_reply: true, input_field_placeholder: "Новая фраза" } },
    );
    quickReplyPrompts.set(`${ctx.chat.id}:${sent.message_id}`, ctx.from.id);
  });

  // The manager's answer to the "new phrase" prompt.
  bot.on("message:text", async (ctx: any, next) => {
    const replyTo = ctx.message?.reply_to_message;
    const key = replyTo ? `${ctx.chat.id}:${replyTo.message_id}` : "";
    if (!key || quickReplyPrompts.get(key) !== ctx.from?.id) return next();
    quickReplyPrompts.delete(key);
    const text = ctx.message.text.trim().slice(0, 1000);
    if (!text || text.startsWith("/")) return next();
    const list = await loadQuickReplies();
    if (list.length >= 50) {
      await ctx.reply("Уже 50 фраз, это максимум. Удалите ненужную и добавьте снова.");
      return;
    }
    const next_ = [...list, text];
    await saveQuickReplies(next_);
    const screen = quickReplyEditor(next_);
    await ctx.reply(`✅ Фраза добавлена.\n\n${screen.text}`, {
      parse_mode: "HTML",
      reply_markup: screen.kb,
    });
  });

  // Admin answers a relayed message by replying to it.
  bot.on("message", async (ctx: any, next) => {
    const from = ctx.from;
    const replyTo = ctx.message?.reply_to_message;
    if (ctx.chat?.type !== "private" || !replyTo || !dbAvailable()) return next();
    const client = await clientForRelay(ctx.chat.id, replyTo.message_id);
    if (!client) return next();
    // Resolve the relay before the permission check. This lets a manager
    // answer a card even during a rolling deploy while the staff cache is
    // still warming up, and prevents that reply from falling through into
    // the guest/concierge handler.
    if (!(await opts.canAnswer(from?.id))) {
      await ctx.reply("Нет прав отвечать клиентам.");
      return;
    }
    if (!client.tg_user_id) {
      await ctx.reply("У этого клиента нет Telegram — ответить через бота нельзя.");
      return;
    }
    const clearDraft = captureAnsweringClear(client.id, from.id);
    const who = managerLabel(from);
    const info = describeMessage(ctx.message);
    let ok = true;
    let deliveryError: unknown;
    let sentId: number | null = null;
    const guestChat = Number(client.tg_user_id);
    const markup = await replyKeyboardFor(
      client.id,
      await storedGuestLang(guestChat),
      managerLinkKeyboard(ctx.message, opts.webAppUrl),
      info.text,
    );
    let viaUsername: string | undefined;
    try {
      // The manager's message lives in their chat with this bot, so another
      // bot can only resend its text, never copy it.
      const msgText: string | undefined = ctx.message.text;
      const delivery = await withGuestDeliveryBudget(
        (admission) =>
          deliverToGuest<any>(
            { id: ctx.me.id, api: ctx.api },
            guestChat,
            "manager_reply",
            client.id,
            (api, own) =>
              own
                ? () =>
                    api.copyMessage(guestChat, ctx.chat.id, ctx.message.message_id, {
                      reply_markup: markup,
                    })
                : msgText
                  ? () =>
                      api.sendMessage(guestChat, msgText, {
                        entities: ctx.message.entities,
                        reply_markup: markup,
                      })
                  : null,
            admission,
          ),
        TELEGRAM_CALL_TIMEOUT_MS,
        "manager reply",
      );
      sentId = delivery.sent.message_id;
      viaUsername = viaOtherBot(delivery, ctx.me.id);
      void moveChoices(delivery.api, guestChat, sentId, isChoices(markup), delivery.botId);
    } catch (e) {
      ok = false;
      deliveryError = e;
      logManagerReplyFailure("direct", e);
    }
    await storeMessage({
      clientId: client.id,
      direction: "out",
      text: info.text,
      media: info.media,
      fileId: info.fileId,
      tgMessageId: sentId,
      author: who,
      delivered: ok,
    });
    if (ok) {
      clearDraft();
      await withTimeout(
        ctx.api.setMessageReaction(ctx.chat.id, ctx.message.message_id, [
          { type: "emoji", emoji: "👍" },
        ]),
        TELEGRAM_CALL_TIMEOUT_MS,
        "reply reaction",
      ).catch(() => ctx.reply("✅ Отправлено клиенту."));
      const buttons = attachedButtons(markup);
      if (buttons)
        await ctx
          .reply(buttons, { reply_parameters: { message_id: ctx.message.message_id } })
          .catch(() => undefined);
      if (viaUsername)
        await ctx
          .reply(
            `ℹ️ У этого бота нет чата с клиентом, поэтому ответ ушёл через @${viaUsername}: клиент общается там.`,
          )
          .catch(() => {});
      notifyOtherManagers(
        ctx.api,
        from.id,
        who,
        client.display_name || "без имени",
        info.text || `[${info.media}]`,
      );
    } else {
      await ctx.reply(`⚠️ ${deliveryFailureText(deliveryError, ctx.me.username)}`);
    }
  });

  // Guest → managers.
  bot.on("message", async (ctx: any, next) => {
    const m = ctx.message;
    const from = ctx.from;
    // A post forwarded from a channel (often one of our profiles: "is she free?")
    // goes to the concierge like any message; it used to get no answer at all.
    if (!isRelayableGuestMessage(m, from, ctx.chat?.type, opts)) return next();
    if (!dbAvailable()) return next();

    const info = describeMessage(m);
    const trouble = RELAY_TROUBLE[botLocale(from.language_code)];
    let clientId: string;
    let progress: any | null = null;
    try {
      // The CRM's unique (client_id, tg_message_id) index is the durable
      // Telegram retry boundary. Claim the incoming message before sending
      // any progress, ACK or manager notification, so a repeated update is
      // completely silent and cannot create duplicate relay side effects.
      const identityKey = telegramIdentityKey(from.id);
      if (!identityKey) return;
      clientId = await upsertTelegramClient(from, "бот");
      const inserted = await storeMessage({
        clientId,
        botId: ctx.me.id,
        direction: "in",
        text: info.text,
        media: info.media,
        fileId: info.fileId,
        tgMessageId: m.message_id,
      });
      if (!inserted) return;
      // A short progress message is attempted only after the durable claim.
      // It is bounded so a slow Telegram API cannot hold the update open.
      progress = await sendProgress(ctx, from.language_code);
    } catch (e) {
      console.error("[relay] storing guest message failed:", e);
      // The guest hears exactly once that it failed (not a generic "hello"
      // from the handlers below as well).
      await ctx.reply(trouble.notStored).catch(() => undefined);
      return;
    }
    const queued = relayWork.enqueue(async () => {
      const brief = await clientBrief(clientId);
      const name = brief?.display_name || from.first_name || "гость";
      const manager = await managerName(brief?.manager_id ?? null).catch(() => null);
      const header =
        `💬 <b>${esc(name)}</b>` +
        (from.username ? ` @${esc(from.username)}` : "") +
        ` · <code>${from.id}</code>` +
        (brief?.leads ? ` · заявок: ${brief.leads}` : "") +
        (manager ? `\n👤 Ответственный: ${esc(manager)}` : "") +
        "\n<i>Нажмите «✍️ Ответить» или ответьте на это сообщение свайпом.</i>";
      const kb = adminKeyboard(clientId, opts.webAppUrl, !!brief?.direct_allowed_at);
      const smartCard = smartSearchCard(info.text, from.language_code, opts.webAppUrl);

      // Each manager gets an independent bounded delivery. One slow or
      // blocked account no longer delays other managers or the guest ACK.
      for (const adminId of adminIdsWith("leads")) {
        const inline = m.text ? `${header}\n\n${esc(m.text)}` : "";
        let headId: number | null = null;
        let copyId: number | null = null;
        enqueueDelivery("guest relay", async () => {
          if (m.text && inline.length <= MAX_TEXT) {
            if (!headId) {
              const sent = await withTimeout<any>(
                ctx.api.sendMessage(adminId, inline, { parse_mode: "HTML", reply_markup: kb }),
                TELEGRAM_CALL_TIMEOUT_MS,
                "manager relay",
              );
              headId = sent.message_id;
            }
            await withTimeout(
              rememberRelay(adminId, headId!, clientId),
              TELEGRAM_CALL_TIMEOUT_MS,
              "relay archive",
            );
            return;
          }
          if (!headId) {
            const head = await withTimeout<any>(
              ctx.api.sendMessage(adminId, header, { parse_mode: "HTML", reply_markup: kb }),
              TELEGRAM_CALL_TIMEOUT_MS,
              "manager relay header",
            );
            headId = head.message_id;
          }
          await withTimeout(
            rememberRelay(adminId, headId!, clientId),
            TELEGRAM_CALL_TIMEOUT_MS,
            "relay header archive",
          );
          if (!copyId) {
            const copy = await withTimeout<any>(
              ctx.api.copyMessage(adminId, ctx.chat.id, m.message_id),
              TELEGRAM_CALL_TIMEOUT_MS,
              "manager relay media",
            );
            copyId = copy.message_id;
          }
          await withTimeout(
            rememberRelay(adminId, copyId!, clientId),
            TELEGRAM_CALL_TIMEOUT_MS,
            "relay media archive",
          );
        });
      }

      // The AI employee's reception (src/bot/ai-reception.ts): on autopilot it
      // answers instead of the usual «передано консьержу».
      const plan = await receptionPlan(clientId, !!info.text, !!info.media).catch(() => null);
      const sendAck = async () => {
        const shouldAck = !(await ackedRecently(clientId));
        const settings = await loadCrmSettings();
        // «Передано консьержу» left the guest guessing how long to wait, which
        // is exactly when a cautious guest writes to a competitor instead.
        const soon = answerTimingLine(botLocale(from.language_code), {
          offHours: false,
          slaMinutes: settings.slaMinutes,
        });
        const text = isOffHours(settings.hours, settings.tzOffset)
          ? offHoursText(settings, from.language_code)
          : [ackText(from.language_code), soon].filter(Boolean).join("\n");
        enqueueDelivery("guest acknowledgement", async () => {
          let edited = false;
          if (progress?.message_id) {
            try {
              await withTimeout(
                ctx.api.editMessageText(ctx.chat.id, progress.message_id, text),
                TELEGRAM_CALL_TIMEOUT_MS,
                "guest acknowledgement edit",
              );
              edited = true;
            } catch {
              // Fall back to a fresh reply when Telegram rejects an edit.
            }
          }
          if (!edited)
            await withTimeout(ctx.reply(text), TELEGRAM_CALL_TIMEOUT_MS, "guest acknowledgement");
          if (shouldAck) await logBotMessage(from.id, text);
        });
      };
      if (plan) {
        void runReception(
          ctx.api,
          {
            clientId,
            guest: from,
            text: info.text,
            media: info.media,
            progressMessageId: plan === "auto" ? progress?.message_id : undefined,
            plan,
          },
          () => void sendAck(),
        ).catch((e) => {
          console.error("[relay] AI reception failed:", e);
          if (plan === "auto") void sendAck();
        });
      }
      if (plan !== "auto") await sendAck();
      if (smartCard) {
        enqueueDelivery("smart search feedback", async () => {
          const smartKeyboard = smartCard.catalogUrl
            ? new InlineKeyboard().webApp(smartCard.openLabel, smartCard.catalogUrl)
            : undefined;
          await withTimeout(
            ctx.api.sendMessage(from.id, smartCard.text, {
              parse_mode: "HTML",
              link_preview_options: { is_disabled: true },
              ...(smartKeyboard ? { reply_markup: smartKeyboard } : {}),
            }),
            TELEGRAM_CALL_TIMEOUT_MS,
            "smart search feedback",
          );
        });
      }
    });
    logRelayMetrics("work-enqueue");
    void queued.catch((error) => {
      if (error instanceof QueueFullError) {
        logRelayMetrics("work-backpressure", true);
        editProgress(ctx, progress, trouble.delayed);
        return;
      }
      if (error instanceof QueueClosedError) {
        logRelayMetrics("work-closed", true);
        editProgress(ctx, progress, trouble.delayed);
        return;
      }
      console.error("[relay] guest work failed:", error);
      editProgress(ctx, progress, trouble.slow);
    });
  });

  // The guest's one-tap answer under a manager's reply (src/bot/client-choices.ts).
  bot.callbackQuery(CHOICE_RE, async (ctx: any) => {
    const [, choice, clientId] = ctx.match as [string, "ok" | "details" | "date" | "ask", string];
    const lang = botLocale(ctx.from?.language_code);
    const brief = await clientBrief(clientId).catch(() => null);
    if (
      !brief ||
      Number(brief.tg_user_id) !== ctx.from?.id ||
      ctx.chat?.type !== "private" ||
      ctx.chat?.id !== ctx.from.id
    )
      return ctx.answerCallbackQuery({ text: choiceText(lang, "notYours") });
    // Only the actual Telegram message/markup is evidence of what was tapped.
    // A legacy affirmative button is never evidence of agreement with a current request.
    const receipt = choiceReceipt(
      ctx.callbackQuery?.message,
      ctx.callbackQuery?.data,
      ctx.me.id,
      ctx.from.id,
    );
    if (choice === "ok" || !receipt) {
      await ctx.answerCallbackQuery({ text: choiceText(lang, "stale"), show_alert: true });
    } else {
      await ctx.answerCallbackQuery();
    }
    // If Telegram did not supply the original button, do not report a click or
    // alter another message. Editing only the tapped markup is a best-effort
    // consumption fence; no repeat notice on failed or uncertain edit.
    if (!receipt || !claimChoiceReceipt(ctx.me.id, ctx.from.id, receipt.messageId)) return;
    let removed = false;
    try {
      await ctx.editMessageReplyMarkup({ reply_markup: { inline_keyboard: [] } });
      removed = true;
    } catch {
      /* another tap or unavailable message; no duplicate notice */
    }
    if (!removed) return;
    const name = brief.display_name || ctx.from.first_name || "гость";
    const card =
      `ℹ️ <b>${esc(name)}</b> нажал кнопку:\n<b>${esc(receipt.label)}</b>\n` +
      `Под сообщением #${receipt.messageId}: ${receipt.excerpt ? `«${esc(receipt.excerpt)}»` : "без текста"}\n` +
      (choice === "ok"
        ? "<i>Устаревшая кнопка. Ничего не подтверждено.</i>"
        : "<i>Это нажатие кнопки, не подтверждение даты или заявки.</i>");
    // Keep the same permitted private manager recipients as the old relay;
    // this is an informational receipt, not a synthetic guest message or action.
    // Do not retry a notice whose delivery is uncertain.
    await Promise.all(
      adminIdsWith("leads").map(async (adminId) => {
        await withTimeout(
          ctx.api.sendMessage(adminId, card, { parse_mode: "HTML" }),
          TELEGRAM_CALL_TIMEOUT_MS,
          "guest choice receipt",
        ).catch(() => undefined);
      }),
    );
    if (choice === "ok") return;
    await ctx.reply(
      choiceText(
        lang,
        choice === "date" ? "datePrompt" : choice === "details" ? "detailsPrompt" : "askPrompt",
      ),
      {
        reply_markup: {
          force_reply: true,
          input_field_placeholder: choiceText(
            lang,
            choice === "date" ? "datePlaceholder" : "askPlaceholder",
          ),
        },
      },
    );
  });

  // The guest corrected a message the concierge already has (a time, a date,
  // a typo in the address): managers get the new wording, otherwise they
  // would act on the old one. Edits of messages that went elsewhere are left alone.
  bot.on("edited_message", async (ctx: any, next) => {
    const m = ctx.editedMessage;
    const from = ctx.from;
    const text = (m?.text ?? m?.caption ?? "").trim();
    if (
      !from ||
      from.is_bot ||
      ctx.chat?.type !== "private" ||
      opts.isAdmin(from.id) ||
      !text ||
      text.startsWith("/") ||
      !dbAvailable()
    )
      return next();
    // Best effort: a failure here is logged, the guest is not bothered over an edit.
    const clientId = await relayedIncoming(from.id, m.message_id).catch((e) => {
      console.error("[relay] edit lookup failed:", e);
      return null;
    });
    if (!clientId) return next();
    const stored = await storeMessage({
      clientId,
      botId: ctx.me.id,
      direction: "in",
      text: `✏️ Исправлено: ${text}`,
      media: null,
      fileId: null,
    }).catch((e) => {
      console.error("[relay] storing guest edit failed:", e);
      return false;
    });
    if (!stored) return;
    const brief = await clientBrief(clientId).catch(() => null);
    const name = brief?.display_name || from.first_name || "гость";
    const card = editedRelayText(name, from.username, from.id, text);
    const kb = adminKeyboard(clientId, opts.webAppUrl, !!brief?.direct_allowed_at);
    for (const adminId of adminIdsWith("leads")) {
      let sentId: number | null = null;
      enqueueDelivery("guest edit", async () => {
        if (!sentId) {
          const sent = await withTimeout<any>(
            ctx.api.sendMessage(adminId, card, { parse_mode: "HTML", reply_markup: kb }),
            TELEGRAM_CALL_TIMEOUT_MS,
            "manager edit relay",
          );
          sentId = sent.message_id;
        }
        await withTimeout(
          rememberRelay(adminId, sentId!, clientId),
          TELEGRAM_CALL_TIMEOUT_MS,
          "edit relay archive",
        );
      });
    }
  });

  // /inbox and the menu's «📥 Входящие»: unanswered conversations right in the bot.
  const showInbox = async (ctx: any) => {
    if (!dbAvailable()) return void (await ctx.reply("БД не подключена (DATABASE_URL)."));
    if (!(await opts.canAnswer(ctx.from?.id))) return ctx.reply("Нет прав на это действие.");
    void touchAdmin(ctx.from);
    const rows = await unreadInbox(10);
    if (!rows.length) {
      await ctx.reply("✨ Все сообщения прочитаны — никто не ждёт ответа.");
      return;
    }
    const kb = new InlineKeyboard();
    const lines = rows.map((r, i) => {
      const name = r.display_name || (r.tg_username ? `@${r.tg_username}` : "без имени");
      kb.text(`${i + 1}. ${name.slice(0, 24)} (${r.unread})`, `inbox:show:${r.client_id}`).row();
      return `${i + 1}. <b>${esc(name)}</b> · ${r.unread} · ${ago(r.last_at)}\n<i>${esc(r.last_text.slice(0, 90) || "[медиа]")}</i>`;
    });
    await ctx.reply(
      `📥 <b>Ждут ответа</b>\nНажмите на клиента, чтобы увидеть переписку и ответить.\n\n${lines.join("\n\n")}`,
      { parse_mode: "HTML", reply_markup: kb },
    );
  };
  bot.command("inbox", async (ctx: any, next) => {
    if (!opts.isAdmin(ctx.from?.id)) return next();
    await showInbox(ctx);
  });
  bot.callbackQuery("inbox:list", async (ctx: any) => {
    if (!opts.isAdmin(ctx.from?.id)) return ctx.answerCallbackQuery();
    await ctx.answerCallbackQuery();
    await showInbox(ctx);
  });

  bot.callbackQuery(/^inbox:(show|read):([0-9a-f-]{36})$/, async (ctx: any) => {
    if (!(await opts.canAnswer(ctx.from?.id)))
      return ctx.answerCallbackQuery({ text: "Недостаточно прав." });
    const [, action, clientId] = ctx.match;
    if (action === "read") {
      await markRead(clientId);
      await ctx.answerCallbackQuery({ text: "Отмечено прочитанным." });
      await ctx.editMessageReplyMarkup({ reply_markup: undefined }).catch(() => {});
      return;
    }
    const c = await clientBrief(clientId);
    if (!c) return ctx.answerCallbackQuery({ text: "Клиент удалён." });
    const msgs = await recentMessages(clientId, 8);
    // Answer first: a failed reply below must not leave the button spinning.
    await ctx.answerCallbackQuery();
    const head =
      `💬 <b>${esc(c.display_name || "без имени")}</b>` +
      (c.tg_username ? ` @${esc(c.tg_username)}` : "");
    const foot = "<i>Нажмите «✍️ Ответить» или ответьте на это сообщение свайпом.</i>";
    const body = fitConversation(
      msgs.map((m) => {
        const who = m.direction === "in" ? "👤" : esc(`↪️ ${m.author ?? ""}`.trim());
        const text = m.text || `[${m.media ?? "сообщение"}]`;
        return `${who} <i>${ago(m.created_at)}</i>\n${esc(text.slice(0, 600))}`;
      }),
      MAX_TEXT - head.length - foot.length - 8,
    );
    const kb =
      adminKeyboard(clientId, opts.webAppUrl, !!c.direct_allowed_at) ?? new InlineKeyboard();
    kb.row().text("✓ Прочитано", `inbox:read:${clientId}`);
    const sent = await ctx.reply(`${head}\n\n${body || "—"}\n\n${foot}`, {
      parse_mode: "HTML",
      reply_markup: kb,
    });
    await rememberRelay(ctx.chat.id, sent.message_id, clientId);
  });

  // "✍️ Ответить": Telegram opens the reply field at once (force_reply), and
  // what the manager types goes to the guest through the Reply handler above.
  const startReply = async (ctx: any, clientId: string) => {
    const c = await clientBrief(clientId);
    if (!c) return ctx.answerCallbackQuery({ text: "Клиент удалён." });
    if (!c.tg_user_id) return ctx.answerCallbackQuery({ text: "У клиента нет Telegram." });
    await ctx.answerCallbackQuery();
    const name = c.display_name || (c.tg_username ? `@${c.tg_username}` : "клиент");
    const busy = answeringNow(clientId, ctx.from.id);
    markAnswering(clientId, ctx.from.id, managerLabel(ctx.from));
    const warn = busy
      ? `⚠️ Этому клиенту сейчас отвечает ${esc(busy.name)}. Проверьте, чтобы не ответить дважды.\n\n`
      : "";
    const sent = await ctx.reply(`${warn}✍️ Ответ для <b>${esc(name)}</b>. Напишите сообщение:`, {
      parse_mode: "HTML",
      reply_markup: {
        force_reply: true,
        input_field_placeholder: `Ответ для ${name}`.slice(0, 64),
      },
    });
    await rememberRelay(ctx.chat.id, sent.message_id, clientId);
  };
  bot.callbackQuery(/^dlg:reply:([0-9a-f-]{36})$/, async (ctx: any) => {
    if (!(await opts.canAnswer(ctx.from?.id)))
      return ctx.answerCallbackQuery({ text: "Недостаточно прав." });
    await startReply(ctx, ctx.match[1]);
  });
  // The same reply field straight from a request card: the answer goes to the
  // guest from the bot, lands in their conversation and takes the request
  // into work, instead of a personal chat with the manager's own account.
  bot.callbackQuery(/^lead:reply:([0-9a-f-]{36})$/, async (ctx: any) => {
    if (!(await opts.canAnswer(ctx.from?.id)))
      return ctx.answerCallbackQuery({ text: "Недостаточно прав." });
    // An old card from before the guest blocked the bot: say so instead of
    // opening a reply that cannot be delivered.
    const blockedAt = await leadGuestBlockedAt(ctx.match[1], ctx.me.id);
    if (blockedAt) {
      logReplyDelivery(ctx.me.id, null, "lead_reply", false, "confirmed_block", ctx.match[1]);
      return ctx.answerCallbackQuery({ text: guestBlockedAlert(blockedAt), show_alert: true });
    }
    const clientId = await leadClientId(ctx.match[1]).catch(() => null);
    if (!clientId)
      return ctx.answerCallbackQuery({
        text: "Клиент ещё не появился в базе. Попробуйте через минуту или напишите лично.",
        show_alert: true,
      });
    await startReply(ctx, clientId);
  });

  // "💡 Подсказать": AI offers a few replies as buttons; one tap sends one.
  bot.callbackQuery(/^ai:sg:([0-9a-f-]{36})$/, async (ctx: any) => {
    if (!(await opts.canAnswer(ctx.from?.id)))
      return ctx.answerCallbackQuery({ text: "Недостаточно прав." });
    const clientId = ctx.match[1];
    await ctx.answerCallbackQuery({ text: "Думаю…" });
    const replies = await suggestReplies(clientId).catch(() => []);
    if (!replies.length)
      return void ctx.reply("ИИ не настроен или не дал ответа. Напишите ответ сами.");
    const preview = randomBytes(12).toString("base64url");
    const expiresAt = Date.now() + AI_PREVIEW_TTL_MS;
    const shown = replies.slice(0, 10);
    if (aiPreviews.size >= MAX_AI_PREVIEWS_PER_BOT) {
      const oldest = aiPreviews.keys().next().value;
      if (oldest !== undefined) aiPreviews.delete(oldest);
    }
    aiPreviews.set(preview, { managerId: ctx.from.id, clientId, expiresAt, replies: shown });
    const kb = new InlineKeyboard();
    shown.forEach((t, i) => kb.text(quickReplyLabel(t, i), `ai:ss:${preview}:${i}`).row());
    kb.text("✖ Закрыть", "qr:x");
    const list = shown.map((t, i) => `<b>${i + 1}.</b> ${esc(t)}`).join("\n\n");
    await ctx.reply(`💡 <b>Варианты ответа</b>: нажмите, чтобы отправить.\n\n${list}`, {
      parse_mode: "HTML",
      reply_markup: kb,
    });
  });

  // Recognize old callback data to explain why it is stale, never to send it.
  bot.callbackQuery(/^ai:ss:([A-Za-z0-9_-]{16}|[0-9a-f-]{36}):(\d)$/, async (ctx: any) => {
    if (!(await opts.canAnswer(ctx.from?.id)))
      return ctx.answerCallbackQuery({ text: "Недостаточно прав." });
    const [, key, idx] = ctx.match;
    const preview = aiPreviews.get(key);
    if (preview && preview.expiresAt <= Date.now()) aiPreviews.delete(key);
    if (!preview || preview.expiresAt <= Date.now() || preview.managerId !== ctx.from?.id)
      return ctx.answerCallbackQuery({ text: "Вариант устарел, запросите заново." });
    const { clientId } = preview;
    const text = preview.replies[Number(idx)];
    if (!text) return ctx.answerCallbackQuery({ text: "Вариант устарел, запросите заново." });
    const clearDraft = captureAnsweringClear(clientId, ctx.from.id);
    const c = await clientBrief(clientId);
    if (!c?.tg_user_id) return ctx.answerCallbackQuery({ text: "У клиента нет Telegram." });
    const who = managerLabel(ctx.from);
    let sentId: number | null = null;
    const guestChat = Number(c.tg_user_id);
    const markup = await replyKeyboardFor(
      clientId,
      await storedGuestLang(guestChat),
      managerLinkKeyboard({ text }, opts.webAppUrl),
      text,
    );
    // Claim after async reads and before the first delivery admission.
    if (aiPreviews.get(key) !== preview || preview.expiresAt <= Date.now())
      return ctx.answerCallbackQuery({ text: "Вариант устарел, запросите заново." });
    aiPreviews.delete(key);
    let deliveryError: unknown;
    let viaUsername: string | undefined;
    try {
      const delivery = await withGuestDeliveryBudget(
        (admission) =>
          deliverToGuest<any>(
            { id: ctx.me.id, api: ctx.api },
            guestChat,
            "ai_suggestion",
            clientId,
            (api) => () => api.sendMessage(guestChat, text, { reply_markup: markup }),
            admission,
          ),
        TELEGRAM_CALL_TIMEOUT_MS,
        "ai suggestion send",
      );
      sentId = delivery.sent.message_id;
      viaUsername = viaOtherBot(delivery, ctx.me.id);
      void moveChoices(delivery.api, guestChat, sentId, isChoices(markup), delivery.botId);
    } catch (e) {
      deliveryError = e;
      logManagerReplyFailure("ai_suggestion", e);
    }
    await storeMessage({
      clientId,
      direction: "out",
      text,
      tgMessageId: sentId,
      author: who,
      delivered: sentId !== null,
    });
    if (sentId === null)
      return ctx.answerCallbackQuery({
        text: deliveryFailureText(deliveryError, ctx.me.username),
        show_alert: true,
      });
    clearDraft();
    await ctx.answerCallbackQuery({
      text: viaUsername ? `✅ Отправлено клиенту через @${viaUsername}` : "✅ Отправлено клиенту",
    });
    await ctx
      .editMessageText(
        `✅ Отправлено клиенту <b>${esc(c.display_name || "без имени")}</b>:\n${esc(text)}${attachedButtons(markup) ? "\n\n" + esc(attachedButtons(markup)) : ""}`,
        {
          parse_mode: "HTML",
        },
      )
      .catch(() => {});
    notifyOtherManagers(ctx.api, ctx.from.id, who, c.display_name || "без имени", text);
  });

  // "🌐 Перевести": the client's last message in Russian for the manager.
  bot.callbackQuery(/^ai:tr:([0-9a-f-]{36})$/, async (ctx: any) => {
    if (!(await opts.canAnswer(ctx.from?.id)))
      return ctx.answerCallbackQuery({ text: "Недостаточно прав." });
    const clientId = ctx.match[1];
    await ctx.answerCallbackQuery({ text: "Перевожу…" });
    const msgs = await recentMessages(clientId, 8).catch(() => []);
    const last = [...msgs].reverse().find((m) => m.direction === "in" && m.text);
    if (!last?.text) return void ctx.reply("Нет текста клиента для перевода.");
    const ru = await translateText(last.text, "ru").catch(() => null);
    if (!ru) return void ctx.reply("ИИ не настроен или не дал перевод.");
    await ctx.reply(`🌐 <b>Перевод</b>:\n${esc(ru)}`, { parse_mode: "HTML" });
  });

  // "🙋 Взять себе": the manager becomes responsible for the client; the
  // others see who took them, and overdue alerts go to that manager only.
  bot.callbackQuery(/^dlg:take:([0-9a-f-]{36})$/, async (ctx: any) => {
    if (!(await opts.canAnswer(ctx.from?.id)))
      return ctx.answerCallbackQuery({ text: "Недостаточно прав." });
    const clientId = ctx.match[1];
    const c = await clientBrief(clientId);
    if (!c) return ctx.answerCallbackQuery({ text: "Клиент удалён." });
    if (Number(c.manager_id) === ctx.from.id)
      return ctx.answerCallbackQuery({ text: "Этот клиент уже ваш." });
    const who = managerLabel(ctx.from);
    void touchAdmin(ctx.from);
    await assignManager(clientId, ctx.from.id, who);
    await ctx.answerCallbackQuery({ text: "🙋 Клиент закреплён за вами." });
    const name = c.display_name || "без имени";
    for (const id of adminIdsWith("leads")) {
      if (id === ctx.from.id) continue;
      enqueueDelivery("take notice", async () => {
        await withTimeout(
          ctx.api.sendMessage(id, `🙋 ${esc(who)} взял(а) клиента <b>${esc(name)}</b>.`, {
            parse_mode: "HTML",
          }),
          TELEGRAM_CALL_TIMEOUT_MS,
          "take notice",
        );
      });
    }
  });

  // "⚡ Быстрый ответ": the saved phrases as buttons, one tap sends one.
  const showQuickReplies = async (ctx: any, clientId: string) => {
    const templates = await loadQuickReplies();
    if (!templates.length)
      return ctx.answerCallbackQuery({
        text: "Фраз пока нет. Добавьте их: админ-меню → «⚡ Быстрые ответы».",
        show_alert: true,
      });
    await ctx.answerCallbackQuery();
    // Render the context once when building the preview. A tap must not
    // re-read mutable templates or recalculate the guest's context.
    const rc = await replyContext(clientId).catch(() => ({}));
    const filled = templates.slice(0, QUICK_REPLY_MAX).map((t) => fillTemplate(t, rc));
    const key = randomBytes(12).toString("base64url");
    if (quickReplyPreviews.size >= MAX_QUICK_REPLY_PREVIEWS_PER_BOT) {
      const oldest = quickReplyPreviews.keys().next().value;
      if (oldest !== undefined) quickReplyPreviews.delete(oldest);
    }
    quickReplyPreviews.set(key, {
      managerId: ctx.from.id,
      clientId,
      expiresAt: Date.now() + QUICK_REPLY_PREVIEW_TTL_MS,
      replies: filled,
    });
    const kb = new InlineKeyboard();
    filled.forEach((t, i) => kb.text(quickReplyLabel(t, i), `qr:s:${key}:${i}`).row());
    kb.text("✏️ Изменить фразы", "qr:menu").text("✖ Закрыть", "qr:x");
    const list = filled.map((t, i) => `<b>${i + 1}.</b> ${esc(t.slice(0, 300))}`).join("\n\n");
    await ctx.reply(
      `⚡ <b>Быстрый ответ</b>: нажмите фразу, и она сразу уйдёт клиенту.\n\n${list}`,
      {
        parse_mode: "HTML",
        reply_markup: kb,
      },
    );
  };
  bot.callbackQuery(/^qr:l:([0-9a-f-]{36})$/, async (ctx: any) => {
    if (!(await opts.canAnswer(ctx.from?.id)))
      return ctx.answerCallbackQuery({ text: "Недостаточно прав." });
    await showQuickReplies(ctx, ctx.match[1]);
  });
  // The same phrases straight from a new request card: a «how much?» request
  // is answered in one tap while the guest is still waiting; the reply lands
  // in their conversation and takes the request into work.
  bot.callbackQuery(/^lead:qr:([0-9a-f-]{36})$/, async (ctx: any) => {
    if (!(await opts.canAnswer(ctx.from?.id)))
      return ctx.answerCallbackQuery({ text: "Недостаточно прав." });
    // An old card from before the guest blocked the bot: say so instead of
    // opening a reply that cannot be delivered.
    const blockedAt = await leadGuestBlockedAt(ctx.match[1], ctx.me.id);
    if (blockedAt) {
      logReplyDelivery(ctx.me.id, null, "lead_quick_reply", false, "confirmed_block", ctx.match[1]);
      return ctx.answerCallbackQuery({ text: guestBlockedAlert(blockedAt), show_alert: true });
    }
    const clientId = await leadClientId(ctx.match[1]).catch(() => null);
    if (!clientId)
      return ctx.answerCallbackQuery({
        text: "Клиент ещё не появился в базе. Попробуйте через минуту или напишите лично.",
        show_alert: true,
      });
    await showQuickReplies(ctx, clientId);
  });

  bot.callbackQuery("qr:x", async (ctx: any) => {
    await ctx.answerCallbackQuery();
    await ctx.deleteMessage().catch(() => {});
  });

  // Old client/index callbacks cannot prove which phrase was shown.
  bot.callbackQuery(/^qr:s:([A-Za-z0-9_-]{16}|[0-9a-f-]{36}):(\d{1,2})$/, async (ctx: any) => {
    if (!(await opts.canAnswer(ctx.from?.id)))
      return ctx.answerCallbackQuery({ text: "Недостаточно прав." });
    const [, key, idx] = ctx.match;
    const preview = quickReplyPreviews.get(key);
    const expired = !!preview && preview.expiresAt <= Date.now();
    if (expired) quickReplyPreviews.delete(key);
    const text = preview?.replies[Number(idx)];
    if (!preview || expired || preview.managerId !== ctx.from?.id || !text)
      return ctx.answerCallbackQuery({ text: "Вариант устарел, откройте список заново." });
    const { clientId } = preview;
    let deliveryError: unknown;
    const clearDraft = captureAnsweringClear(clientId, ctx.from.id);
    const c = await clientBrief(clientId);
    if (!c) return ctx.answerCallbackQuery({ text: "Клиент удалён." });
    if (!c.tg_user_id) return ctx.answerCallbackQuery({ text: "У клиента нет Telegram." });
    const who = managerLabel(ctx.from);
    let sentId: number | null = null;
    const guestChat = Number(c.tg_user_id);
    const markup = await replyKeyboardFor(
      clientId,
      await storedGuestLang(guestChat),
      managerLinkKeyboard({ text }, opts.webAppUrl),
      text,
    );
    // Claim the exact preview just before admission. Concurrent callbacks
    // can finish the reads above, but only one may initiate a delivery.
    if (quickReplyPreviews.get(key) !== preview || preview.expiresAt <= Date.now())
      return ctx.answerCallbackQuery({ text: "Вариант устарел, откройте список заново." });
    quickReplyPreviews.delete(key);
    let viaUsername: string | undefined;
    try {
      const delivery = await withGuestDeliveryBudget(
        (admission) =>
          deliverToGuest<any>(
            { id: ctx.me.id, api: ctx.api },
            guestChat,
            "quick_reply",
            clientId,
            (api) => () => api.sendMessage(guestChat, text, { reply_markup: markup }),
            admission,
          ),
        TELEGRAM_CALL_TIMEOUT_MS,
        "quick reply",
      );
      sentId = delivery.sent.message_id;
      viaUsername = viaOtherBot(delivery, ctx.me.id);
      void moveChoices(delivery.api, guestChat, sentId, isChoices(markup), delivery.botId);
    } catch (e) {
      logManagerReplyFailure("quick_reply", e);
      deliveryError = e;
    }
    await storeMessage({
      clientId,
      direction: "out",
      text,
      tgMessageId: sentId,
      author: who,
      delivered: sentId !== null,
    });
    if (sentId === null) {
      await ctx.answerCallbackQuery({
        text: deliveryFailureText(deliveryError, ctx.me.username),
        show_alert: true,
      });
      return;
    }
    clearDraft();
    await ctx.answerCallbackQuery({
      text: viaUsername ? `✅ Отправлено клиенту через @${viaUsername}` : "✅ Отправлено клиенту",
    });
    const name = c.display_name || "без имени";
    await ctx
      .editMessageText(
        `✅ Отправлено клиенту <b>${esc(name)}</b>:\n${esc(text)}${attachedButtons(markup) ? "\n\n" + esc(attachedButtons(markup)) : ""}`,
        {
          parse_mode: "HTML",
        },
      )
      .catch(() => {});
    notifyOtherManagers(ctx.api, ctx.from.id, who, name, text);
  });

  // A manager lets the guest move to a private chat.
  bot.callbackQuery(/^dlg:allow:([0-9a-f-]{36})$/, async (ctx: any) => {
    if (!(await opts.canAnswer(ctx.from?.id)))
      return ctx.answerCallbackQuery({ text: "Недостаточно прав." });
    const clientId = ctx.match[1];
    const result = await withDistributedJobLock(`direct-invite:${clientId}`, async () => {
      const c = await clientBrief(clientId);
      if (!c?.tg_user_id) return { text: "У клиента нет Telegram.", allowed: false };
      if (c.direct_allowed_at) return { text: "Личный диалог уже разрешён.", allowed: true };
      const who = ctx.from.username ? `@${ctx.from.username}` : ctx.from.first_name || "менеджер";
      const invite = directChatInvite(
        await storedGuestLang(Number(c.tg_user_id)),
        ctx.from.first_name ?? "",
        ctx.from.username,
        ctx.from.id,
      );
      // A queued lock or the guest lookup may outlast the operator's access.
      if (!(await opts.canAnswer(ctx.from?.id)))
        return { text: "Недостаточно прав.", allowed: false };
      try {
        await ctx.api.sendMessage(
          Number(c.tg_user_id),
          invite.html,
          { parse_mode: "HTML", link_preview_options: { is_disabled: true } },
          AbortSignal.timeout(TELEGRAM_CALL_TIMEOUT_MS),
        );
      } catch (e) {
        const failure = relayFailureCategory(e);
        console.warn("[relay] allow direct failed:", failure);
        const text =
          failure === "blocked"
            ? "Telegram подтвердил блокировку этого бота. Ссылка не доставлена."
            : failure === "chat_not_found"
              ? "У этого бота нет доступа к чату. Блокировка не подтверждена."
              : failure === "deactivated"
                ? "Telegram сообщил, что аккаунт клиента деактивирован."
                : failure === "temporary"
                  ? "Доставка ссылки не подтверждена. Проверьте диалог перед повтором."
                  : "Приглашение не подтверждено. Блокировка не подтверждена.";
        return { text, allowed: false };
      }
      try {
        await allowDirect(clientId, who);
        await storeMessage({ clientId, direction: "out", text: invite.plain, author: who });
      } catch (e) {
        console.warn("[relay] allow direct not saved:", relayFailureCategory(e));
        return { text: "Ссылка клиенту отправлена, но в карточке не сохранилась.", allowed: false };
      }
      return { text: "Клиенту отправлена ссылка на личный чат.", allowed: true };
    }).catch((e: unknown) => {
      console.warn("[relay] allow direct lock failed:", relayFailureCategory(e));
      return null;
    });
    if (!result || !dbAvailable()) {
      await ctx.answerCallbackQuery({
        text: "Итог приглашения не подтверждён. Проверьте диалог перед повтором.",
      });
      return;
    }
    if (!result.acquired) {
      await ctx.answerCallbackQuery({ text: "Приглашение уже отправляется. Проверьте результат." });
      return;
    }
    await ctx.answerCallbackQuery({ text: result.value.text });
    if (result.value.allowed) {
      await ctx
        .editMessageReplyMarkup({ reply_markup: adminKeyboard(clientId, opts.webAppUrl, true) })
        .catch(() => {});
    }
  });
}

const DIRECT_INVITE = {
  ru: (name: string) => `✦ Консьерж ${name} готов продолжить с вами в личном чате:`,
  en: (name: string) => `✦ Concierge ${name} is ready to continue with you in a private chat:`,
  ar: (name: string) => `✦ الكونسيرج ${name} مستعد لمتابعة الحديث معك في محادثة خاصة:`,
} as const;

/**
 * The guest's invitation to a manager's private chat, in the guest's language.
 * A manager without a username gets a tappable mention: a bare tg://user link
 * in plain text is not clickable in Telegram.
 */
export function directChatInvite(
  locale: "ru" | "en" | "ar",
  firstName: string,
  username: string | undefined,
  userId: number,
): { html: string; plain: string } {
  const lead = DIRECT_INVITE[locale](firstName.trim())
    .replace(/\s+:$/, ":")
    .replace(/\s{2,}/g, " ");
  if (username) {
    const url = `https://t.me/${username}`;
    return { html: `${esc(lead)} ${url}`, plain: `${lead} ${url}` };
  }
  const label =
    firstName.trim() || (locale === "ru" ? "написать" : locale === "ar" ? "مراسلة" : "message");
  return {
    html: `${esc(lead)} <a href="tg://user?id=${userId}">${esc(label)}</a>`,
    plain: `${lead} tg://user?id=${userId}`,
  };
}

/** The managers' card for a guest's corrected message; fits one Telegram message. */
export function editedRelayText(
  name: string,
  username: string | undefined,
  userId: number,
  text: string,
): string {
  const head =
    `✏️ <b>${esc(name)}</b>` +
    (username ? ` @${esc(username)}` : "") +
    ` · <code>${userId}</code> исправил(а) сообщение:`;
  const foot = "<i>Нажмите «✍️ Ответить» или ответьте на это сообщение свайпом.</i>";
  const room = MAX_TEXT - head.length - foot.length - 8;
  // Cut the guest's text, not its escaped form: half an "&amp;" breaks the HTML.
  let raw = text;
  while (raw.length > 0 && esc(raw).length > room) raw = raw.slice(0, Math.floor(raw.length * 0.9));
  const body = esc(raw) + (raw.length < text.length ? "…" : "");
  return `${head}\n\n${body}\n\n${foot}`;
}

/** "5 мин назад", "3 ч назад", "12.10". */
export function ago(at: string | Date, now = Date.now()): string {
  const min = Math.max(0, Math.round((now - new Date(at).getTime()) / 60_000));
  if (min < 1) return "только что";
  if (min < 60) return `${min} мин назад`;
  if (min < 24 * 60) return `${Math.round(min / 60)} ч назад`;
  return new Date(at).toLocaleDateString("ru-RU", { day: "2-digit", month: "2-digit" });
}

/** Keep a malformed admin list from producing duplicate Telegram messages. */
export function taskReminderRecipients(assigneeId: number | null, admins: number[]): number[] {
  return [...new Set(assigneeId ? [assigneeId] : admins)];
}

export function taskReminderText(
  t: Pick<DueTask, "display_name" | "tg_username" | "text">,
): string {
  const name = t.display_name || (t.tg_username ? `@${t.tg_username}` : "клиент");
  return `⏰ <b>Напоминание</b> · ${esc(name)}\n${esc(t.text)}`;
}

/** Log only project-owned categories. Transport diagnostics can contain private data. */
function relayFailureCategory(error: unknown): string {
  let category = "other";
  try {
    const observed = deliveryFailureOf(error);
    if (
      observed === "blocked" ||
      observed === "chat_not_found" ||
      observed === "deactivated" ||
      observed === "temporary"
    )
      category = observed;
  } catch {
    // A diagnostic must not change the result of the underlying operation.
  }
  return category;
}

function logManagerReplyFailure(route: "direct" | "ai_suggestion" | "quick_reply", error: unknown) {
  console.warn("[relay] manager reply failed:", route, relayFailureCategory(error));
}

function telegramSendError(error: unknown): SendError {
  if (error instanceof SendError) return error;
  const e = error as {
    message?: unknown;
    error_code?: unknown;
    parameters?: { retry_after?: unknown };
  };
  return new SendError(
    typeof e?.message === "string" ? e.message : "Telegram task reminder failed",
    typeof e?.error_code === "number" ? e.error_code : undefined,
    typeof e?.parameters?.retry_after === "number" ? e.parameters.retry_after : undefined,
  );
}

let reminderTimer: ReturnType<typeof setInterval> | undefined;
let lastSweep = 0;

/**
 * Every minute: alert about guests left without an answer and remind managers
 * about tasks whose time has come. Every hour: create "time to get in touch"
 * and important-date tasks.
 */
export function startTaskReminders(bot: Bot, webAppUrl: string): void {
  if (reminderTimer || !dbAvailable()) return;
  const card = (clientId: string) =>
    webAppUrl
      ? new InlineKeyboard()
          .webApp("Карточка клиента", `${webAppUrl}/admin?client=${clientId}`)
          .text("✓ Прочитано", `inbox:read:${clientId}`)
      : undefined;
  const tick = async () => {
    try {
      const settings = await loadCrmSettings();
      // Out of working hours nobody is expected to answer within minutes.
      if (!isOffHours(settings.hours, settings.tzOffset)) {
        for (const c of await takeOverdueConversations(settings.slaMinutes)) {
          const to = c.manager_id ? [Number(c.manager_id)] : adminIdsWith("leads");
          const name = c.display_name || (c.tg_username ? `@${c.tg_username}` : "клиент");
          const text =
            `🔴 <b>Клиент ждёт ответа</b> · ${esc(name)} · ${ago(c.waiting_since)}\n` +
            `<i>${esc((c.text || "[медиа]").slice(0, 200))}</i>`;
          for (const id of to)
            await bot.api
              .sendMessage(id, text, { parse_mode: "HTML", reply_markup: card(c.client_id) })
              .catch((e) => console.warn("[sla] alert failed:", (e as Error).message));
        }
      }
      if (Date.now() - lastSweep > 3600_000) {
        lastSweep = Date.now();
        await createRevisitTasks(settings.revisitDays);
        await createDateTasks(settings.tzOffset);
      }
    } catch (e) {
      console.error("[crm] sweep failed:", e);
    }
    try {
      for (const t of await takeDueTasks()) {
        const to = taskReminderRecipients(
          t.assignee_id ? Number(t.assignee_id) : null,
          adminIdsWith("leads"),
        );
        const kb = webAppUrl
          ? new InlineKeyboard().webApp(
              "Карточка клиента",
              `${webAppUrl}/admin?client=${t.client_id}`,
            )
          : undefined;
        for (const id of to) {
          const send = async () => {
            await bot.api.sendMessage(id, taskReminderText(t), {
              parse_mode: "HTML",
              reply_markup: kb,
            });
          };
          try {
            await send();
          } catch (e) {
            // takeDueTasks claims before delivery to prevent duplicate sends
            // across instances. Retry transient Telegram failures in-process;
            // permanent failures are surfaced to the existing alert channel.
            retryInBackground(send, telegramSendError(e), (last) => {
              reportError("task-reminder", last);
            });
          }
        }
      }
    } catch (e) {
      console.error("[tasks] reminder sweep failed:", e);
    }
  };
  reminderTimer = setInterval(() => void tick(), 60_000);
  reminderTimer.unref?.();
}
