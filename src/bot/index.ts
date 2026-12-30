/* eslint-disable @typescript-eslint/no-explicit-any */
import { refreshAutoTexts } from "@/server/auto-messages";
import { registerModelWeekly, startModelWeekly } from "./model-weekly";
import { startBirthdays } from "./birthday";
import { registerBaseReturn, startRepeatReminders } from "./base-return";
import { registerPass } from "./pass";
import {
  Bot,
  BotError,
  Keyboard,
  InlineKeyboard,
  GrammyError,
  HttpError,
  API_CONSTANTS,
} from "grammy";
import { runChatsConcurrently, type UpdateScheduler } from "./concurrency";
import { floodRetry } from "./flood-retry";
import { deliveryStatus, isBotBlockedError } from "./delivery-status";
import { observeBotReachability } from "@/server/bot-reachability";
import { botIdFromToken } from "@/lib/bot-reachability";
import { startBroadcastWorker } from "./broadcast-worker";
import { registerProfileIntake } from "./intake";
import { registerVerify } from "./verify";
import {
  applyPromo,
  manualOrderStartText,
  registerClub,
  registerClubReceipts,
  sendClubOffer,
} from "./club";
import { registerReviews } from "./reviews";
import { registerStoplist } from "./stoplist";
import { registerBanGate } from "./ban-gate";
import { startBanSync } from "@/server/client-ban";
import { handleStaffStart, registerStaff } from "./staff";
import { refreshStaff, startStaffSync } from "@/server/staff";
import { registerLoyalty, sendBonus } from "./loyalty";
import { acceptReferral, REF_RE, referralText } from "@/server/loyalty";
import { registerGifts } from "./gifts";
import { registerInline } from "./inline";
import { registerLiveProof, startLiveProofSweep } from "./live-proof";
import { registerSigns } from "./signs";
import { registerVanish, startVanishSweep } from "./vanish";
import { registerQuiet } from "./quiet";
import { registerModelAgent, startModelAgent } from "./model-agent";
import { registerEvening, startForesight } from "./evening";
import { offerUsernameMatch, registerRecognition } from "./recognition";
import { registerWelcome, startWelcomeSeries } from "./welcome";
import { registerAlternatives } from "./alternatives";
import { announceTrackedLead, linkTrackedLead, TRACK_RE, trackReply } from "@/server/lead-track";
import { registerSources } from "./sources";
import { ensureBotProfileTexts } from "./profile-text";
import { startFormFollowups } from "./form-followup";
import { startWinback } from "./winback";
import { startWarmSignals } from "./warm-signals";
import { registerBusinessVault } from "./business-vault";
import { WARM_SETTING } from "@/server/warm-signals";
import { RETURN_SETTING } from "@/server/app-presence";
import { VAULT_DELETED_SETTING } from "@/server/business-vault";
import { SMART_TAGS_SETTING } from "@/server/smart-contacts";
import { DIGEST_SETTING } from "@/server/newcomer-digest";
import { WINBACK_SETTING } from "@/server/winback";
import { registerProfileAlerts, startProfileAlerts } from "./profile-alerts";
import { WELCOME_SETTING } from "@/server/welcome";
import { launchChecklist, launchText } from "@/server/launch";
import { CLUB_PRICE_KEYS, STARS_INVOICE_MAX, STARS_PRICE_MAX, splitStars } from "@/server/club";
import { fmtParts } from "@/lib/club-price-sync";
import { registerVideoCheck } from "./video-check";
import { alignPricesToStars } from "@/server/club-prices";
import { registerListings } from "./listings";
import { registerChannelPosts } from "./channel-posts";
import { registerAiStaff } from "./ai-staff";
import { registerAiContent, startAiContent } from "./ai-content-run";
import { registerAiReception } from "./ai-reception";
import { startAiDuty } from "./ai-duty-run";
import { startScheduledPosts } from "./scheduled-posts-run";
import { registerBroadcast } from "./broadcast";
import { registerUsers } from "./users";
import { registerMirror } from "./mirror";
import { registerBotApi } from "./bot-apis";
import { registerModelChat } from "./model-chat";
import { LISTING_PRICE_KEYS, publishBlocker } from "@/server/listings";
import {
  registerAdminMenu,
  registerStaleAdminButton,
  sendAdminMenu,
  cancelMenuPrompt,
  MENU_BUTTON,
} from "./menu";
import {
  GUEST_MENU_BUTTON,
  guestMenuReplyKeyboard,
  registerGuestMenu,
  sendGuestMenu,
} from "./guest-menu";
import { publicProfileAvailable, registerBrowse, sendCityDeck, sendProfileCard } from "./browse";
import { registerScreens } from "./screen";
import { registerSectionArt } from "./section-art";
import { backupStatusLine, registerBackup } from "./backup";
import { registerUsernames } from "./usernames";
import { enhanceStatusLine } from "@/server/photo-enhance";
import { adminIds, hasPerm, isOwnerId, ownerIds } from "@/server/telegram-auth";
import { pickByShortId, SHORT_ID_ERROR } from "./short-id";
import { BRAND } from "@/lib/site";
import { normalizeWebAppUrl } from "@/server/webapp-url";
import {
  dbAvailable,
  listProfiles,
  deleteProfile,
  updateProfile,
  setSetting,
  getSettings,
  listLeads,
  getLeadById,
  type LeadStatus,
} from "@/server/db";
import {
  changeLeadStatus,
  deliverInquiry,
  escapeHtml as esc,
  formatNewBotUser,
  guestBlockedAlert,
  inquirySchema,
  leadKeyboard,
  clientChatUrl,
  LEAD_STATUS_LABEL,
} from "@/server/inquiry";
import { deletePhotoFiles } from "@/server/uploads";
import { announceProfile, retractOrAlert } from "@/server/channel";
import { getBotStatus, markStatus, recordBotError, recordConflict } from "./status";
import { trackTelegram, audit, findClientIdByTg } from "@/server/crm";
import { newUserContext, registerNewUserActions } from "./new-user";
import { notifyAudienceEvent } from "@/server/audience-alerts";
import { recordTouch } from "@/server/marketing/touch";
import { notifyAdmins, notifyAdminsQueued, newBotUserKeyboard } from "@/server/inquiry";
import { leadGuestBlockedAt, leadGuestBlockObservation } from "@/server/guest-reach";
import { recheckLeadBlockCard } from "./lead-block-card";
import { registerRelay, startTaskReminders } from "./relay";
import { addPrimaryWebApp, APP_BUTTON, ensurePinnedAppCard } from "./app-entry";
import { buildRequestReceipt } from "@/server/request-receipt";
import { sendRequestRoomStatus } from "./request-room-status";
import { registerIntentCapsule } from "./intent-capsule";
import { isConflict, pollingOutage, pollingRetryDelay } from "./polling";
import { reportError } from "@/server/alerts";
import { runsBackgroundWork } from "@/server/cluster-ipc";
import { apologizeForFailure, FAILURE_TEXT, fallbackLocale } from "./fallback";
import { releaseMetadataFromEnv } from "@/server/health-panel";

let started = false;
let bot: Bot | null = null;

// Kept on globalThis like the status: the Nitro plugin and the SSR entry may
// load this module separately, and shutdown must reach whichever one started.
const liveBot = globalThis as typeof globalThis & {
  __trumpCurvesBot?: Bot;
  __trumpCurvesScheduler?: UpdateScheduler;
};

const WEBAPP_URL = normalizeWebAppUrl(process.env.WEBAPP_URL);

// Closed by default: with ADMIN_IDS unset nobody can manage profiles or
// settings (previously every Telegram user was treated as an admin).
function isAdmin(id?: number): boolean {
  return !!id && adminIds().includes(id);
}

// Mini Apps opened from a reply-keyboard button get NO signed initData, so the
// guest arrived anonymous: profile, payments and the closed catalogue showed
// "sign in". The app is therefore opened only from signed launch points: inline
// buttons (the guest menu) and the chat menu button. The reply keyboard holds
// only a text button: the admin menu for admins, the guest menu for guests;
// sending it also replaces the old keyboard that carried the unsigned app button.
function launchKeyboard(admin: boolean, locale: BotLocale) {
  if (admin) return new Keyboard().text(MENU_BUTTON).resized().persistent(true);
  return guestMenuReplyKeyboard(locale);
}

// Reply with a Web App button, falling back to a plain reply if Telegram
// rejects it (typically an invalid WEBAPP_URL → 400 on the button). The user is
// never left unanswered because of a broken button.
async function replyWithWebAppFallback(
  ctx: any,
  text: string,
  other: Record<string, unknown> & { reply_markup?: unknown },
): Promise<void> {
  if (!other.reply_markup) {
    await ctx.reply(text, other);
    return;
  }
  try {
    await ctx.reply(text, other);
  } catch (e) {
    console.error("[bot] reply with Web App button failed, retrying without it:", e);
    recordBotError(e);
    const rest = { ...other };
    delete rest.reply_markup;
    await ctx.reply(text, rest);
  }
}

type BotLocale = "ru" | "en" | "ar";

function localeOf(ctx: any): BotLocale {
  const code = String(ctx.from?.language_code ?? "ru").toLowerCase();
  return code.startsWith("ru") ? "ru" : code.startsWith("ar") ? "ar" : "en";
}

export function nonAdminHint(locale: BotLocale): string {
  if (locale === "ar") {
    return `مرحبًا! الكتالوج والطلب الخاص في تطبيق ${BRAND.name}: الزر أدناه أو /start. ما يستطيعه البوت: /help`;
  }
  return locale === "ru"
    ? `Здравствуйте! Каталог и частный запрос — в приложении ${BRAND.name}: кнопка ниже или /start. Что умеет бот: /help`
    : `Hello! The catalogue and private requests are in the ${BRAND.name} app: tap the button below or send /start. What the bot can do: /help`;
}

export function publicHelp(locale: BotLocale, appAvailable: boolean): string {
  if (locale === "ru") {
    return [
      `<b>${BRAND.name} · что умеет бот</b>`,
      "",
      appAvailable
        ? "Каталог, анкеты и частный запрос — в приложении, кнопки ниже. Вопрос консьержу можно просто написать сюда, в чат."
        : "Приложение сейчас недоступно. Попробуйте позже или напишите менеджеру прямо сюда.",
      "",
      "<b>Каталог</b>",
      "/menu — меню бота: все разделы кнопками",
      "/role — сменить сценарий: клиент, модель или агентство",
      "/evening — вечер одной фразой: консьерж подберёт сам",
      "/browse — анкеты с фото прямо в чате",
      "/start — открыть приложение",
      "/premium — закрытый каталог · /terms — его условия",
      "/news — присылать новые анкеты в вашем городе",
      "",
      "<b>Общение</b>",
      "/chats — анонимные чаты с моделями",
      "/stop — выйти из чата с моделью и вернуться к консьержу",
      "/brief — сохранить город и язык для консьержа",
      "",
      "<b>Мой аккаунт</b>",
      "/profile — заявки, доступ, оплаты и настройки",
      "/bonus — мой статус и ссылка-приглашение для друга",
      "/gift — подарить доступ к закрытому каталогу",
      "/paysupport — помощь с оплатой",
      "",
      "<b>Безопасность</b>",
      "/check — проверить, что аккаунт, сайт или реквизиты действительно наши",
      "/vanish — исчезающий чат · /quiet — уведомления без звука",
      "/signs — заказ одним стикером, без слов",
      "",
      "<b>Моделям и агентствам</b>",
      "/join — разместить анкету · /my — мои анкеты",
    ].join("\n");
  }
  if (locale === "ar") {
    return [
      `<b>${BRAND.name} · ما يستطيعه البوت</b>`,
      "",
      appAvailable
        ? "الكتالوج والملفات والطلب الخاص في التطبيق، الأزرار أدناه. ولسؤال الكونسيرج اكتب هنا مباشرة."
        : "التطبيق غير متاح مؤقتًا. حاول لاحقًا أو اكتب إلى المدير هنا مباشرة.",
      "",
      "<b>الكتالوج</b>",
      "/menu — قائمة البوت: كل الأقسام بالأزرار",
      "/role — تغيير المسار: عميل أو عارضة أو وكالة",
      "/evening — أمسية بجملة واحدة: الكونسيرج يختار بنفسه",
      "/browse — ملفات بالصور هنا في المحادثة",
      "/start — فتح التطبيق",
      "/premium — الكتالوج الخاص · /terms — شروطه",
      "/news — إرسال الملفات الجديدة في مدينتك",
      "",
      "<b>المحادثات</b>",
      "/chats — محادثات مجهولة الهوية مع العارضات",
      "/stop — الخروج من محادثة العارضة والعودة إلى الكونسيرج",
      "/brief — حفظ مدينتك ولغتك للكونسيرج",
      "",
      "<b>حسابي</b>",
      "/profile — الطلبات والوصول والمدفوعات والإعدادات",
      "/bonus — مستواي ورابط دعوة لصديق",
      "/gift — إهداء الوصول إلى الكتالوج الخاص",
      "/paysupport — المساعدة في الدفع",
      "",
      "<b>الأمان</b>",
      "/check — تحقّق من أن الحساب أو الموقع أو بيانات الدفع تخصّنا فعلًا",
      "/vanish — المحادثة المختفية · /quiet — إشعارات صامتة",
      "/signs — اطلب بملصق واحد بلا كلمات",
      "",
      "<b>للعارضات والوكالات</b>",
      "/join — إضافة ملف · /my — ملفاتي",
    ].join("\n");
  }
  return [
    `<b>${BRAND.name} · what this bot can do</b>`,
    "",
    appAvailable
      ? "The catalogue, profiles and private requests are in the app, buttons below. To ask the concierge anything, just write here."
      : "The app is temporarily unavailable. Please try again later or write to the manager right here.",
    "",
    "<b>Catalogue</b>",
    "/menu — the bot menu: every section as a button",
    "/role — change your path: client, model or agency",
    "/evening — an evening in one sentence: the concierge picks for you",
    "/browse — profiles with photos right in the chat",
    "/start — open the app",
    "/premium — private catalogue · /terms — its terms",
    "/news — get new profiles in your city",
    "",
    "<b>Conversations</b>",
    "/chats — anonymous chats with models",
    "/stop — leave a model chat and return to the concierge",
    "/brief — save your city and language for the concierge",
    "",
    "<b>My account</b>",
    "/profile — requests, access, payments and settings",
    "/bonus — my status and an invitation link for a friend",
    "/gift — give access to the private catalogue",
    "/paysupport — payment support",
    "",
    "<b>Safety</b>",
    "/check — verify that an account, site or payment details are really ours",
    "/vanish — vanishing chat · /quiet — silent notifications",
    "/signs — order with one sticker, no words",
    "",
    "<b>Models and agencies</b>",
    "/join — submit a profile · /my — my profiles",
  ].join("\n");
}

/** Start parameters answered by their own screen instead of the guest menu. */
export function hasOwnStartScreen(param: string): boolean {
  return (
    param === "profile" ||
    param === "bonus" ||
    /^[pc]_[0-9a-f-]{36}$/i.test(param) ||
    /^rp_[a-z2-9]{8}_[0-9a-f-]{36}$/i.test(param) ||
    /^rb_[a-z2-9]{8}_(?:[a-z][a-z-]{0,40}|all)$/i.test(param) ||
    /^premium(?:_[a-z][a-z-]{0,40})?$/.test(param) ||
    /^promo_[A-Za-z0-9]{3,20}$/.test(param)
  );
}

/** First lines of the guest's /start, per language. */
const START_TEXT = {
  ru: {
    tagline: "<i>Частное международное агентство сопровождения.</i>",
    promise: "Приватность, вкус и безупречная организация.",
    how: "Анкеты, свободные даты и стоимость — в приложении: синяя кнопка «Смотреть анкеты» ниже, кнопка вверху чата или «Каталог» слева от поля ввода. Вопрос консьержу можно просто написать сюда.",
    more: "\nЧто умеет бот: /help · Вы модель или агентство? Разместить анкету: /join",
    shared: "С вами поделились анкетой.",
    fromChannel: "Анкета из нашего канала.",
    openProfile: "✦ Открыть анкету",
    gone: "Эта анкета больше недоступна. Откройте каталог, чтобы выбрать другую.",
  },
  en: {
    tagline: "<i>Private international concierge agency.</i>",
    promise: "Privacy, taste and flawless organisation.",
    how: "Profiles, free dates and rates are in the app: the blue “View profiles” button below, the pinned button at the top, or “Catalogue” left of the message field. Or simply write to the concierge here.",
    more: "\nWhat the bot can do: /help · Are you a model or agency? Submit a profile: /join",
    shared: "Someone shared a profile with you.",
    fromChannel: "A profile from our channel.",
    openProfile: "✦ Open the profile",
    gone: "This profile is no longer available. Open the catalogue to choose another one.",
  },
  ar: {
    tagline: "<i>وكالة دولية خاصة لخدمات المرافقة.</i>",
    promise: "خصوصية وذوق رفيع وتنظيم لا تشوبه شائبة.",
    how: "الخدمة كاملة داخل Mini App: استخدم الزر أدناه أو «الكتالوج» بجانب حقل الكتابة، أو اكتب إلى الكونسيرج هنا مباشرة.",
    more: "\nما يستطيعه البوت: /help · هل أنتِ عارضة أو وكالة؟ لإضافة ملف: /join",
    shared: "شارك أحدهم ملفًا معك.",
    fromChannel: "ملف من قناتنا.",
    openProfile: "✦ افتح الملف",
    gone: "هذا الملف لم يعد متاحًا. افتح الكتالوج لاختيار ملف آخر.",
  },
} satisfies Record<BotLocale, Record<string, string>>;

/**
 * The guest's /start and /help need one clear entry into the Mini App. The
 * catalogue, matching and profile areas are reachable from the app itself;
 * bot-native actions remain available through /menu and commands.
 */
export function guestAppKeyboard(locale: BotLocale, webAppUrl: string): InlineKeyboard | undefined {
  if (!webAppUrl) return undefined;
  return addPrimaryWebApp(new InlineKeyboard(), APP_BUTTON[locale], webAppUrl);
}

/**
 * A command nothing else answered. Guests used to get silence (e.g. /stop
 * outside a model chat, a mistyped command); now they always hear back.
 */
export function unknownCommandText(locale: BotLocale, command: string, admin = false): string {
  const cmd = command.replace(/@.*$/, "").toLowerCase();
  const ru = locale === "ru";
  if (cmd === "/stop") {
    if (locale === "ar")
      return "أنت لست في محادثة مع عارضة الآن: كل ما تكتبه هنا يصل إلى الكونسيرج. محادثاتك: /chats";
    return ru
      ? "Сейчас вы не в чате с моделью: всё, что вы пишете сюда, получает консьерж. Ваши чаты: /chats"
      : "You are not in a model chat right now: everything you write here goes to the concierge. Your chats: /chats";
  }
  if (cmd === "/cancel") {
    if (locale === "ar") return "لا يوجد ما يمكن إلغاؤه الآن.";
    return ru ? "Сейчас нечего отменять." : "There is nothing to cancel.";
  }
  if (admin) {
    return ru
      ? `Команда ${cmd} не найдена или недоступна с вашими правами. Всё управление — в /menu, справка — /help.`
      : `Unknown command ${cmd}, or your rights don't include it. Everything is in /menu, help is in /help.`;
  }
  if (locale === "ar") {
    return `لا أعرف الأمر ${cmd}. ما يستطيعه البوت: /help. ولسؤال الكونسيرج اكتب هنا رسالة عادية.`;
  }
  return ru
    ? `Не знаю команду ${cmd}. Список того, что умеет бот: /help. А вопрос консьержу можно просто написать сюда обычным сообщением.`
    : `I don't know the command ${cmd}. See what the bot can do: /help. To ask the concierge, just write here as a normal message.`;
}

export function unavailableDeepLink(locale: BotLocale, kind: "profile" | "app"): string {
  if (locale === "ar") {
    return kind === "profile"
      ? "رابط هذا الملف غير متاح مؤقتًا لأن التطبيق غير متصل. أرسل /help أو حاول لاحقًا."
      : "التطبيق غير متاح مؤقتًا. أرسل /help أو حاول لاحقًا.";
  }
  if (locale === "ru") {
    return kind === "profile"
      ? "Эта ссылка на анкету временно недоступна: приложение не подключено. Отправьте /help или попробуйте позже."
      : "Приложение временно недоступно. Отправьте /help или попробуйте позже.";
  }
  return kind === "profile"
    ? "This profile link is temporarily unavailable because the app is offline. Send /help or try again later."
    : "The app is temporarily unavailable. Send /help or try again later.";
}

/**
 * Something a person wrote or sent (text, media, a location, a contact), as
 * opposed to a service message (a payment, Mini App data, a pinned message).
 */
export function isGuestContent(message: object): boolean {
  const m = message as Record<string, unknown>;
  return [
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
  ].some((k) => m[k] !== undefined);
}

const seenStarts = new Set<string>();
const seenUpdateIds = new Set<string>();

/** Telegram may redeliver one update; claim its update id once per process. */
function isRepeatedUpdate(updateId: unknown, botId: number): boolean {
  if (typeof updateId !== "number" || !Number.isSafeInteger(updateId) || updateId < 0) return false;
  const key = `${botId}:${updateId}`;
  if (seenUpdateIds.has(key)) return true;
  seenUpdateIds.add(key);
  if (seenUpdateIds.size > 10_000) seenUpdateIds.delete(seenUpdateIds.values().next().value!);
  return false;
}

/**
 * Deliver the first-start alert even when the staff cache is still warming
 * up after a deploy. A temporary Telegram failure is already queued by
 * notifyAdminsQueued, so retry only when there was genuinely nobody to send
 * to; this avoids duplicate alerts.
 */
async function announceNewBotUser(from: any, startParam: string | null): Promise<void> {
  const context = await newUserContext(startParam);
  const text = formatNewBotUser(from, startParam, context);
  const clientId = dbAvailable() ? await findClientIdByTg(from.id).catch(() => null) : null;
  const kb = newBotUserKeyboard(from.id, clientId, WEBAPP_URL, from.username);
  let result = await notifyAdminsQueued(text, kb);
  if (!result.sent && !result.queued && dbAvailable()) {
    await refreshStaff().catch((e) =>
      console.warn("[bot] staff refresh for new-user alert failed:", e),
    );
    result = await notifyAdminsQueued(text, kb);
  }
  if (!result.sent && !result.queued) {
    console.warn(
      `[bot] new-user alert was not delivered for Telegram ID ${from.id}: ` +
        "no lead admins or BOT_TOKEN is unavailable",
    );
  }
}

/** The label of the button left of the message field, per language. */
// "Открыть" said nothing about what opens; the catalogue is the reason to tap.
export const MENU_BUTTON_LABEL = { ru: "Каталог", en: "Catalogue", ar: "الكتالوج" } as const;
const menuButtonLocale = new Map<number, BotLocale>();

/**
 * The bot-wide menu button is labelled in Russian; a guest whose Telegram is in
 * English or Arabic gets their own label in their chat, set once per process.
 */
async function localizeMenuButton(ctx: any, locale: BotLocale): Promise<void> {
  const chatId = ctx.chat?.id;
  if (!WEBAPP_URL || !chatId || ctx.chat.type !== "private") return;
  const had = menuButtonLocale.get(chatId);
  if (had === locale || (had === undefined && locale === "ru")) return;
  menuButtonLocale.set(chatId, locale);
  if (menuButtonLocale.size > 20_000) menuButtonLocale.clear();
  await ctx.api
    .setChatMenuButton({
      chat_id: chatId,
      menu_button: {
        type: "web_app",
        text: MENU_BUTTON_LABEL[locale],
        web_app: { url: WEBAPP_URL },
      },
    })
    .catch((e: Error) => {
      menuButtonLocale.delete(chatId);
      console.warn("[bot] per-chat menu button failed:", e.message);
    });
}

async function resolveByShortId(short: string) {
  return pickByShortId(await listProfiles(), short);
}

/** Which build answers: the commit and deployment Railway reports for this process. */
function releaseLine(): string {
  const r = releaseMetadataFromEnv();
  const parts = [
    r.commitSha ? `коммит <code>${esc(r.commitSha.slice(0, 7))}</code>` : "коммит неизвестен",
    r.deploymentId ? `деплой <code>${esc(r.deploymentId.slice(0, 8))}</code>` : "",
    r.builtAt ? `собран ${r.builtAt}` : "",
  ].filter(Boolean);
  return `Версия: ${parts.join(", ")}`;
}

async function buildStatusText(): Promise<string> {
  const st = getBotStatus();
  let profilesLine = "Анкет: — (БД не подключена)";
  if (st.dbAvailable) {
    try {
      const all = await listProfiles();
      const published = all.filter((p) => p.status === "published").length;
      profilesLine = `Анкет: ${all.length} (опубликовано: ${published})`;
    } catch (e) {
      console.error("[bot] status listProfiles failed:", e);
      profilesLine = "Анкет: ошибка запроса к БД (см. логи)";
    }
  }
  const yn = (v: boolean) => (v ? "да" : "нет");
  return [
    "<b>Состояние бота</b>",
    `Бот: ${st.username ? "@" + esc(st.username) : "—"}`,
    `Запущен: ${yn(st.started)}${st.startedAt ? ` (${st.startedAt})` : ""}`,
    `Long polling: ${yn(st.polling)}${st.pollingSince ? ` (с ${st.pollingSince})` : ""}`,
    releaseLine(),
    st.conflicts
      ? `⚠️ Конфликт 409: ${st.conflicts} раз, последний ${st.lastConflictAt}. ` +
        "Если это не момент деплоя, этот же токен опрашивает второй процесс " +
        "(старый деплой, вторая реплика, локальная копия) и часть гостей получает его ответы."
      : "Конфликтов 409 нет: токен опрашивает только этот процесс.",
    `WEBAPP_URL: ${WEBAPP_URL ? esc(WEBAPP_URL) : "не задан"}`,
    `БД: ${st.dbAvailable ? "подключена" : "не подключена"}`,
    profilesLine,
    await backupStatusLine(),
    await enhanceStatusLine(),
    st.lastError
      ? `Последняя ошибка (${st.lastError.at || "время неизвестно"}):\n<code>${esc(st.lastError.message)}</code>`
      : "Ошибок не зафиксировано.",
    "",
    "Что ещё нужно для запуска: /launch",
  ].join("\n");
}

const menuOptions = {
  isAdmin,
  isOwner: isOwnerId,
  webAppUrl: WEBAPP_URL,
  statusText: buildStatusText,
};

export function startBot(): void {
  // Also check the shared (globalThis) status: if this module were ever
  // evaluated twice, a second poller would cause a 409 Conflict.
  if (started || getBotStatus().started) return;
  // One poller per token: in a multi-process server only the leader polls.
  if (!runsBackgroundWork()) return;
  const token = process.env.BOT_TOKEN;
  if (!token) {
    console.log("[bot] BOT_TOKEN not set — bot disabled.");
    return;
  }
  if (adminIds().length === 0) {
    console.warn(
      "[bot] ADMIN_IDS is empty — admin commands are disabled and inquiries are only " +
        "stored in the DB. Set ADMIN_IDS to your Telegram user id.",
    );
  }
  // Managers invited by the owner join the admins once loaded from the DB.
  const staffReady = startStaffSync();
  // Fully blocked guests, before the first update is handled.
  void startBanSync();
  // A graceful shutdown is reversible in tests and in a long-lived host;
  // don't let the previous stop request suppress a later explicit start.
  stopping = false;
  started = true;
  seenUpdateIds.clear();
  bot = new Bot(token);
  // Innermost transformer: a 429 is waited out before any other layer sees it.
  bot.api.config.use(floodRetry());
  liveBot.__trumpCurvesBot = bot;
  markStatus({ started: true, startedAt: new Date().toISOString() });
  console.log(
    `[bot] config: webapp=${WEBAPP_URL || "—"} admins=${adminIds().length} db=${dbAvailable() ? "on" : "off"}`,
  );

  // All update handlers live in configureHandlers so a mirror bot (a guest's own
  // bot running this same service, see mirror-run.ts) gets the identical set.
  // The main bot passes primary:true, which also starts the once-per-deployment
  // background jobs (sweeps, reminders); mirrors get handlers only.
  liveBot.__trumpCurvesScheduler = configureHandlers(bot, { primary: true });

  // bot.start() resolves only once polling STOPS, so it must not be awaited
  // here. Run the pre-flight + launch in the background and surface any
  // startup rejection loudly — otherwise a failed start is silently swallowed.
  void setCommandMenu(bot);
  void ensureBotProfileTexts(bot.api);
  void launchPolling(bot, staffReady);
}

/**
 * Register every update handler on a bot instance and return its per-chat
 * scheduler. The main bot and every mirror bot share this exact configuration,
 * so a guest talking to a mirror sees the same catalogue, flows and commands.
 *
 * `primary` is true only for the main bot: it additionally starts the
 * once-per-deployment background jobs (profile alerts, follow-ups, win-back,
 * sweeps, task reminders). Mirrors never run those — their proactive outreach
 * would double-send to shared users and cannot reach the main bot's users at
 * all — so a mirror is a live alternate entrance, not a second broadcaster.
 */
export function configureHandlers(bot: Bot, { primary }: { primary: boolean }): UpdateScheduler {
  // Install on every bot, including mirrors. Never share a user's delivery state.
  const deliveryBotId = botIdFromToken(bot.token);
  registerBotApi(deliveryBotId, bot.api, () => (bot.isInited() ? bot.botInfo.username : undefined));
  bot.api.config.use(
    deliveryStatus({
      onBlocked: (id, startedAt) =>
        observeBotReachability(deliveryBotId, id, "blocked", "telegram-api", new Date(), startedAt),
      onActive: (id, startedAt) =>
        observeBotReachability(deliveryBotId, id, "active", "telegram-api", new Date(), startedAt),
      onUnavailable: (id, state, startedAt) =>
        observeBotReachability(deliveryBotId, id, state, "telegram-api", new Date(), startedAt),
    }),
  );
  // Telegram retries are claimed before any handler can create a side effect.
  // Durable DB uniqueness remains the boundary across process restarts.
  bot.use(async (ctx, next) => {
    if (isRepeatedUpdate(ctx.update.update_id, ctx.me.id)) return;
    await next();
  });

  // «Хранилище»: managers' own chats with clients via Telegram Business.
  // First, so no guest flow ever treats those messages as written to the bot.
  registerBusinessVault(bot, { isAdmin });

  // Diagnostics: log every incoming update so Railway logs show whether
  // messages reach the bot at all (no message bodies beyond a short preview).
  // Only commands are logged verbatim — never free text from guests.
  bot.use(async (ctx, next) => {
    const text = ctx.message?.text ?? "";
    const kind = text.startsWith("/")
      ? text.split(/\s/, 1)[0]
      : ctx.message
        ? "[message]"
        : "[update]";
    console.log(
      `[bot] update #${ctx.update.update_id} from ${ctx.from?.id ?? "?"}` +
        `${isAdmin(ctx.from?.id) ? " (admin)" : ""}: ${kind}`,
    );
    await next();
  });

  // Fully blocked guests stop here: nothing below ever runs for them.
  registerBanGate(bot, { isAdmin });

  // One live screen per private chat: navigation redraws a single message
  // instead of piling up menus (see screen.ts). Before every handler.
  // Telegram sends reply-keyboard taps as message:text, so any flow that reads
  // a guest's free text must let these pass instead of eating the menu key.
  const controlTexts = [...Object.values(GUEST_MENU_BUTTON), MENU_BUTTON];
  const menuButtons = new Set<string>(controlTexts);
  registerScreens(bot, {
    isOpener: (text) => text.startsWith("/") || menuButtons.has(text),
    home: (ctx) =>
      isAdmin(ctx.from?.id)
        ? sendAdminMenu(ctx, menuOptions)
        : sendGuestMenu(ctx, WEBAPP_URL, true),
  });

  registerSectionArt(bot, { webAppUrl: WEBAPP_URL, isAdmin });

  // Client base: remember who writes to the bot (their public Telegram
  // profile and when). Admins are not clients. Never blocks the reply.
  bot.use(async (ctx, next) => {
    const from = ctx.from;
    if (from && !from.is_bot && ctx.chat?.type === "private" && !isAdmin(from.id) && ctx.message) {
      const text = ctx.message.text ?? "";
      if (text.startsWith("/start")) {
        const param = String(text.split(/\s+/)[1] ?? "").slice(0, 64) || null;
        const startKey = `${ctx.me.id}:${from.id}:${param ?? ""}`;
        const firstStartForLink = !seenStarts.has(startKey);
        seenStarts.add(startKey);
        if (seenStarts.size > 10_000) seenStarts.delete(seenStarts.keys().next().value!);
        if (firstStartForLink) {
          void trackTelegram(from, "bot_start", { startParam: param, botId: ctx.me.id }).then(
            (newBotUser) => {
              if (newBotUser) {
                void notifyAudienceEvent({
                  kind: "bot",
                  user: from,
                  botUsername: ctx.me.username,
                }).catch(recordBotError);
                void announceNewBotUser(from, param);
                void offerUsernameMatch(from);
              }
              void recordTouch({ tgUserId: from.id }, param, "bot");
            },
          );
        }
      } else if (isGuestContent(ctx.message)) {
        // A user can write to the bot directly without pressing /start (for
        // example after finding it in Telegram search). Track that first
        // touch as a bot start too, so the manager gets the same durable new
        // user alert and a later /start cannot create a duplicate alert.
        void trackTelegram(from, "bot_message", { botId: ctx.me.id }).then((newBotUser) => {
          if (newBotUser) {
            void notifyAudienceEvent({
              kind: "bot",
              user: from,
              botUsername: ctx.me.username,
            }).catch(recordBotError);
            void announceNewBotUser(from, null);
            void offerUsernameMatch(from);
          }
        });
      }
    }
    await next();
  });

  // Vanishing chat: remembers the messages of guests who switched it on, from
  // here on, so every later handler's messages are covered.
  registerVanish(bot, { isAdmin });
  // Quiet notifications: sends to whoever asked for it arrive without sound.
  registerQuiet(bot, { isAdmin });
  // «Пропуск по списку»: join requests to our resources, the owner's list file.
  registerPass(bot);
  registerModelAgent(bot, { controlTexts });
  registerModelWeekly(bot);
  registerEvening(bot, { isAdmin, controlTexts });
  // "I've been your guest before": contact button and manager confirmations,
  // before model chats and the relay, so a shared contact isn't forwarded.
  registerRecognition(bot, { isAdmin });

  // Telegram delivers a service message after the guest grants write access.
  // This is not a /start and does not subscribe them to anything.
  bot.on("message:write_access_allowed", async (ctx) => {
    const { chat, from } = ctx;
    if (
      chat.type !== "private" ||
      chat.id <= 0 ||
      isAdmin(chat.id) ||
      (from && (from.is_bot || from.id !== chat.id))
    )
      return;
    const guest = from ?? chat;
    await trackTelegram(guest, "bot_write_allowed", {
      botId: ctx.me.id,
      observedAt: new Date(ctx.message.date * 1000),
    });
  });

  // A guest stopped (blocked) the bot or allowed it again.
  bot.on("my_chat_member", async (ctx) => {
    const upd = ctx.myChatMember;
    if (upd.chat.type !== "private" || isAdmin(upd.from.id)) return;
    const st = upd.new_chat_member.status;
    if (st === "kicked")
      await trackTelegram({ ...upd.from, id: upd.chat.id }, "bot_blocked", {
        botId: ctx.me.id,
        observedAt: new Date(upd.date * 1000),
      });
    else if (st === "member")
      await trackTelegram({ ...upd.from, id: upd.chat.id }, "bot_unblocked", {
        botId: ctx.me.id,
        observedAt: new Date(upd.date * 1000),
      });
  });

  // Personal data: any guest can see where to manage it and erase it.
  bot.command(["profile", "me"], async (ctx) => {
    if (!WEBAPP_URL) {
      await ctx.reply(unavailableDeepLink(localeOf(ctx), "app"));
      return;
    }
    await sendRequestRoomStatus(ctx, WEBAPP_URL);
  });

  registerIntentCapsule(bot, WEBAPP_URL);

  // Buttons from the removed "delete my data" flow, still in old chats:
  // stop the spinner and take the dead buttons away.
  bot.callbackQuery([/^forget:(yes|no)$/, "gm:forget"], async (ctx) => {
    await ctx.answerCallbackQuery();
    if (ctx.callbackQuery.data.startsWith("forget:"))
      await ctx.editMessageReplyMarkup({ reply_markup: undefined }).catch(() => {});
  });

  // The guest's button menu (/menu and the "☰ Menu" button under the message
  // field). Before model chats and the relay, so the button text is never
  // forwarded to a model or the concierge.
  registerGuestMenu(bot, { isAdmin, webAppUrl: WEBAPP_URL });
  registerStaleAdminButton(bot, isAdmin);
  // Public profiles as photo cards right in the chat (/browse, the menu).
  registerBrowse(bot, { webAppUrl: WEBAPP_URL });
  // Video verification of a profile by its model: /videocheck, ?start=vc_<id>
  // and the recorded video (only while a code is waiting).
  registerVideoCheck(bot);

  // Paid self-placement by models and agencies. First, so its deep links
  // (?start=join / c_ / r_) and form answers win over the generic handlers;
  // everything else passes through.
  // Receipts for closed-catalogue RUB/crypto orders: only guests with an unpaid
  // order are intercepted, before any upload or chat handler sees the file.
  registerClubReceipts(bot, { isAdmin, webAppUrl: WEBAPP_URL });
  // Anonymous gifts: their deep link (?start=g_<code>) and
  // invoices are handled here; club and listing payments pass through.
  registerGifts(bot, { isAdmin, webAppUrl: WEBAPP_URL });
  // @<bot> in any chat: send a friend a recommendation.
  registerInline(bot, WEBAPP_URL, isAdmin);
  registerListings(bot, { isAdmin, webAppUrl: WEBAPP_URL });
  registerChannelPosts(bot, { isAdmin, webAppUrl: WEBAPP_URL });
  registerAiStaff(bot, { isAdmin });
  registerAiContent(bot);
  registerAiReception(bot);
  void import("@/server/ai-staff/journal").then((j) => j.pruneAiActions()).catch(() => {});
  registerBroadcast(bot);
  registerUsers(bot, { webAppUrl: WEBAPP_URL });
  registerMirror(bot);
  // A кружок with the guest's code word, proving the model is real. Before
  // the model chat, which would otherwise relay the кружок as a message.
  // «Язык без слов»: a sticker from the guest's own pack is a whole request.
  // Before the model chat and the relay, which would pass the sticker on.
  registerSigns(bot);
  registerLiveProof(bot, { isAdmin, webAppUrl: WEBAPP_URL });
  if (primary) startLiveProofSweep(bot.api);
  // Anonymous client ⇄ model chat: its deep link (?start=m_<profile>), /chats,
  // /stop, and messages of anyone with an open chat — before the concierge relay.
  registerModelChat(bot, { isAdmin, webAppUrl: WEBAPP_URL });
  // Personal links for people from the agency's base: ?start=hi_<token>.
  registerBaseReturn(bot);

  bot.command("start", async (ctx) => {
    // A manager invitation from the owner: t.me/<bot>?start=staff_<token>.
    if (await handleStaffStart(ctx)) {
      if (isAdmin(ctx.from?.id)) await sendAdminMenu(ctx, menuOptions);
      return;
    }
    const admin = isAdmin(ctx.from?.id);
    const locale = localeOf(ctx);
    // A request sent from the website, followed in Telegram: ?start=lt_<code>.
    const tracked = TRACK_RE.exec(String(ctx.match ?? ""));
    if (tracked && ctx.from) {
      const result = await linkTrackedLead(tracked[1], ctx.from).catch((e) => {
        console.error("[track] linking failed:", e);
        return { status: "unknown" } as const;
      });
      const reply = trackReply(result, ctx.from.language_code);
      await replyWithWebAppFallback(ctx, reply.text, { reply_markup: reply.replyMarkup });
      if (result.status === "linked")
        await announceTrackedLead(result.lead).catch((e) => console.error("[track]", e));
      return;
    }
    const manualOrder = /^manual_([0-9a-f-]{36})$/i.exec(String(ctx.match ?? ""));
    if (manualOrder) {
      await ctx.reply(
        await manualOrderStartText(manualOrder[1], ctx.from?.id, ctx.from?.language_code),
        {
          parse_mode: "HTML",
        },
      );
      return;
    }
    if (!admin) void localizeMenuButton(ctx, locale);
    // Once per chat: a pinned card whose button opens the app from anywhere.
    if (!admin) await ensurePinnedAppCard(ctx, locale, WEBAPP_URL);
    const text = [
      `<b>${BRAND.name}</b>`,
      START_TEXT[locale].tagline,
      "",
      START_TEXT[locale].promise,
      WEBAPP_URL ? START_TEXT[locale].how : unavailableDeepLink(locale, "app"),
      admin
        ? locale === "ru"
          ? `\n<b>Админ:</b> всё управление — кнопкой «${MENU_BUTTON}» внизу.`
          : `\n<b>Admin:</b> use the “${MENU_BUTTON}” button below.`
        : START_TEXT[locale].more,
    ]
      .filter(Boolean)
      .join("\n");
    // Falls back to a plain reply if the Web App button is rejected.
    await replyWithWebAppFallback(ctx, text, {
      parse_mode: "HTML",
      reply_markup: launchKeyboard(admin, locale),
    });
    if (admin && WEBAPP_URL) {
      await replyWithWebAppFallback(ctx, locale === "ru" ? "Приложение:" : "App:", {
        reply_markup: new InlineKeyboard().webApp(`✦ Открыть ${BRAND.name}`, WEBAPP_URL),
      });
    }
    if (admin) await sendAdminMenu(ctx, menuOptions);
    // A plain /start, an ad link (src_) or a friend's invite (ref_) opens the
    // guest menu with the catalogue button; a deep link with its own screen
    // (a profile, the offer, a promo, the bonus) shows that screen instead.
    // Ad guests used to get only the greeting and no button into the app.
    if (!admin && !hasOwnStartScreen(String(ctx.match ?? ""))) await sendGuestMenu(ctx, WEBAPP_URL);
    if (ctx.match === "profile" && WEBAPP_URL) await sendRequestRoomStatus(ctx, WEBAPP_URL);

    // Personal invitation link of another guest: t.me/<bot>?start=ref_<code>.
    const ref = REF_RE.exec(String(ctx.match ?? ""));
    if (ref && ctx.from && dbAvailable()) {
      const outcome = await acceptReferral(ctx.from.id, ref[1]).catch((e) => {
        console.error("[loyalty] referral failed:", e);
        return null;
      });
      if (outcome === "linked") await ctx.reply(referralText("linked", ctx.from.language_code));
    }
    if (ctx.match === "bonus") await sendBonus(ctx, WEBAPP_URL);

    // Shared profile link: t.me/<bot>?start=p_<profile id> (c_ from our channel).
    const shared = /^[pc]_([0-9a-f-]{36})$/i.exec(String(ctx.match ?? ""));
    if (shared && !WEBAPP_URL) {
      await ctx.reply(unavailableDeepLink(locale, "profile"));
    } else if (shared && WEBAPP_URL) {
      const intro =
        shared[0][0].toLowerCase() === "c"
          ? START_TEXT[locale].fromChannel
          : START_TEXT[locale].shared;
      // A public profile with a photo: its card right in the chat.
      const shown = await sendProfileCard(ctx, WEBAPP_URL, shared[1].toLowerCase(), intro).catch(
        (e) => {
          console.error("[bot] profile card failed:", e);
          return false;
        },
      );
      const canOpenProfile =
        shown || (await publicProfileAvailable(shared[1].toLowerCase()).catch(() => false));
      if (!shown && canOpenProfile)
        await replyWithWebAppFallback(ctx, intro, {
          reply_markup: new InlineKeyboard().webApp(
            START_TEXT[locale].openProfile,
            `${WEBAPP_URL}/profiles/${shared[1].toLowerCase()}`,
          ),
        });
      else if (!shown && !canOpenProfile)
        await replyWithWebAppFallback(ctx, START_TEXT[locale].gone, {
          reply_markup: guestAppKeyboard(locale, WEBAPP_URL),
        });
    }
    // From an inline card someone shared (@bot in a chat): a profile or a city
    // deck, carrying the sender's referral. rp_<ref>_<profile>, rb_<ref>_<city>.
    const relP = /^rp_([a-z2-9]{8})_([0-9a-f-]{36})$/i.exec(String(ctx.match ?? ""));
    const relB = /^rb_([a-z2-9]{8})_([a-z][a-z-]{0,40}|all)$/i.exec(String(ctx.match ?? ""));
    if ((relP || relB) && ctx.from && dbAvailable()) {
      const code = (relP ?? relB)![1].toLowerCase();
      const outcome = await acceptReferral(ctx.from.id, code).catch((e) => {
        console.error("[loyalty] referral failed:", e);
        return null;
      });
      if (outcome === "linked") await ctx.reply(referralText("linked", ctx.from.language_code));
    }
    if (relP && !WEBAPP_URL) {
      await ctx.reply(unavailableDeepLink(locale, "profile"));
    } else if (relP && WEBAPP_URL) {
      const shown = await sendProfileCard(
        ctx,
        WEBAPP_URL,
        relP[2].toLowerCase(),
        START_TEXT[locale].shared,
      ).catch((e) => {
        console.error("[bot] shared profile card failed:", e);
        return false;
      });
      const canOpenProfile =
        shown || (await publicProfileAvailable(relP[2].toLowerCase()).catch(() => false));
      if (!shown && canOpenProfile)
        await replyWithWebAppFallback(ctx, START_TEXT[locale].shared, {
          reply_markup: new InlineKeyboard().webApp(
            START_TEXT[locale].openProfile,
            `${WEBAPP_URL}/profiles/${relP[2].toLowerCase()}`,
          ),
        });
      else if (!shown && !canOpenProfile)
        await replyWithWebAppFallback(ctx, START_TEXT[locale].gone, {
          reply_markup: guestAppKeyboard(locale, WEBAPP_URL),
        });
    } else if (relB && WEBAPP_URL) {
      await sendCityDeck(ctx, WEBAPP_URL, relB[2].toLowerCase()).catch((e) =>
        console.error("[bot] shared city deck failed:", e),
      );
    }
    // Closed catalogue offer: t.me/<bot>?start=premium;
    // ?start=premium_<city slug> opens that city's prices.
    const premium = /^premium(?:_([a-z][a-z-]{0,40}))?$/.exec(String(ctx.match ?? ""));
    if (premium) await sendClubOffer(ctx, WEBAPP_URL, premium[1]);
    // Promo link: t.me/<bot>?start=promo_<CODE> activates a closed-catalogue discount.
    const promo = /^promo_([A-Za-z0-9]{3,20})$/.exec(String(ctx.match ?? ""));
    if (promo) await applyPromo(ctx, WEBAPP_URL, promo[1]);
  });

  // Admin panel: an INLINE Web App button. Mini Apps opened from a reply-keyboard
  // button (or a plain link) do not receive signed initData with the user, so
  // the /admin page could never authorize them. Inline buttons always do.
  bot.command("admin", async (ctx) => {
    if (!isAdmin(ctx.from?.id)) {
      console.log(`[bot] /admin refused for ${ctx.from?.id ?? "?"} (not in ADMIN_IDS)`);
      // The person's own id: an owner the bot doesn't recognise can compare
      // it with ADMIN_IDS (another account, a typo, another deployment).
      await ctx.reply(
        `${nonAdminHint(localeOf(ctx))}\n\nTelegram ID: <code>${ctx.from?.id ?? "—"}</code>`,
        { parse_mode: "HTML" },
      );
      return;
    }
    if (!WEBAPP_URL) {
      await ctx.reply(
        "WEBAPP_URL не задан на сервере — кнопка админки временно недоступна. Проверьте /status.",
      );
      return;
    }
    const kb = new InlineKeyboard().webApp("⚙︎ Открыть админку", `${WEBAPP_URL}/admin`);
    await replyWithWebAppFallback(
      ctx,
      [
        `<b>Админка ${BRAND.name}</b>`,
        "Нажмите кнопку ниже — она открывает панель с подписанными данными Telegram.",
        `Ваш Telegram ID: <code>${ctx.from?.id ?? "—"}</code>`,
        "",
        "Если кнопка не появилась — проверьте WEBAPP_URL командой /status.",
      ].join("\n"),
      { parse_mode: "HTML", reply_markup: kb },
    );
  });

  bot.command("help", async (ctx) => {
    if (!isAdmin(ctx.from?.id)) {
      const locale = localeOf(ctx);
      await replyWithWebAppFallback(ctx, publicHelp(locale, !!WEBAPP_URL), {
        parse_mode: "HTML",
        reply_markup: guestAppKeyboard(locale, WEBAPP_URL),
      });
      return;
    }
    await sendAdminMenu(ctx, menuOptions);
  });

  // "Is this really Trump Curves?": /check @username, phone, site, card or wallet.
  registerVerify(bot);

  bot.command("status", async (ctx) => {
    if (!isAdmin(ctx.from?.id)) {
      await ctx.reply(nonAdminHint(localeOf(ctx)));
      return;
    }
    await ctx.reply(await buildStatusText(), { parse_mode: "HTML" });
  });

  // What still stops guests from finding us, writing and paying (owner checklist).
  bot.command("launch", async (ctx, next) => {
    if (!isAdmin(ctx.from?.id)) return next();
    await ctx.reply(launchText(await launchChecklist(), esc), { parse_mode: "HTML" });
  });

  bot.command("list", async (ctx, next) => {
    if (!isAdmin(ctx.from?.id)) return next();
    if (!hasPerm(ctx.from!.id, "profiles")) return ctx.reply("Нет прав на это действие.");
    if (!dbAvailable()) return ctx.reply("БД не подключена (DATABASE_URL).");
    const all = await listProfiles();
    if (!all.length) return ctx.reply("Анкет пока нет. Перешлите пост из канала.");
    const lines = all
      .slice(0, 50)
      .map(
        (p) =>
          `${p.featured ? "⭐" : "•"} <b>${esc(p.name)}</b> ${p.age}, ${esc(p.city_slug)} ` +
          `[${p.status === "published" ? "виден" : "скрыт"}] <code>${p.id.slice(0, 8)}</code>`,
      );
    await ctx.reply(lines.join("\n"), { parse_mode: "HTML" });
  });

  // Same rights as the panel: deleting is the owner's, the rest need "profiles".
  const canEditProfiles = (id?: number) => isAdmin(id) && hasPerm(id!, "profiles");
  const adminAction = (
    name: string,
    allowed: (id?: number) => boolean,
    fn: (p: Awaited<ReturnType<typeof listProfiles>>[number], ctx: any) => Promise<string>,
  ) =>
    bot.command(name, async (ctx, next) => {
      if (!isAdmin(ctx.from?.id)) return next();
      if (!allowed(ctx.from?.id)) return ctx.reply("Нет прав на это действие.");
      if (!dbAvailable()) return ctx.reply("БД не подключена (DATABASE_URL).");
      const arg = ctx.match?.toString().trim();
      if (!arg) return ctx.reply(`Укажите id: /${name} <id>`);
      const pick = await resolveByShortId(arg);
      if (!pick.ok) return ctx.reply(SHORT_ID_ERROR[pick.reason]);
      const msg = await fn(pick.profile, ctx);
      await ctx.reply(msg, { parse_mode: "HTML" });
    });

  adminAction("delete", isOwnerId, async ({ id }) => {
    await retractOrAlert(id, "deleted");
    await deletePhotoFiles(await deleteProfile(id));
    return "🗑 Удалено.";
  });
  adminAction("feature", canEditProfiles, async (p) => {
    await updateProfile(p.id, { featured: !p.featured });
    return p.featured ? "Снято с «избранного»." : "⭐ Добавлено в «избранное».";
  });
  adminAction("hide", canEditProfiles, async ({ id }) => {
    await updateProfile(id, { status: "draft" });
    return "Скрыто из каталога.";
  });
  adminAction("show", canEditProfiles, async ({ id }) => {
    const blocked = await publishBlocker(id);
    if (blocked) return esc(blocked);
    await updateProfile(id, { status: "published" });
    void announceProfile(id);
    return "Опубликовано.";
  });

  bot.command("settings", async (ctx, next) => {
    if (!isOwnerId(ctx.from?.id)) return next();
    if (!dbAvailable()) return ctx.reply("БД не подключена (DATABASE_URL).");
    const s = await getSettings();
    const contact = ["telegram", "whatsapp", "email", "phone", "hours"];
    await ctx.reply(
      [
        "<b>Контакты</b>",
        ...contact.map((k) => `${k}: ${esc(s[k] || "—")}`),
        "",
        "<b>Настройки</b>",
        `source_channel: ${esc(s.source_channel || "— (любой источник)")}`,
        `info_channel: ${esc(s.info_channel || "— (не публиковать)")}`,
        ...CLUB_PRICE_KEYS.map((k) => `${k}: ${esc(s[k] || "— (по умолчанию)")}`),
        ...LISTING_PRICE_KEYS.map((k) => `${k}: ${esc(s[k] || "— (по умолчанию)")}`),
        "",
        "Изменить: /set &lt;ключ&gt; &lt;значение&gt;",
        "Напр.: /set source_channel @mychannel",
      ].join("\n"),
      { parse_mode: "HTML" },
    );
  });

  bot.command("set", async (ctx, next) => {
    if (!isOwnerId(ctx.from?.id)) return next();
    if (!dbAvailable()) return ctx.reply("БД не подключена (DATABASE_URL).");
    const arg = ctx.match?.toString().trim() ?? "";
    const sp = arg.indexOf(" ");
    if (sp < 0) return ctx.reply("Формат: /set <ключ> <значение>");
    const key = arg.slice(0, sp).trim().toLowerCase();
    const value = arg.slice(sp + 1).trim();
    const allowed = [
      "telegram",
      "whatsapp",
      "email",
      "phone",
      "hours",
      "source_channel",
      "info_channel",
      ...CLUB_PRICE_KEYS,
      ...LISTING_PRICE_KEYS,
      WELCOME_SETTING,
      WINBACK_SETTING,
      WARM_SETTING,
      RETURN_SETTING,
      VAULT_DELETED_SETTING,
      SMART_TAGS_SETTING,
      DIGEST_SETTING,
    ];
    if (!allowed.includes(key))
      return ctx.reply(`Ключ должен быть одним из: ${allowed.join(", ")}`);
    const stars = Number(value);
    if (
      (CLUB_PRICE_KEYS as readonly string[]).includes(key) &&
      !(Number.isInteger(stars) && stars > 0 && stars <= STARS_PRICE_MAX)
    )
      return ctx.reply("Цена в звёздах — целое число от 1 до 10 000 000.");
    await setSetting(key, value);
    // A Stars price brings the same plan's USDT and rouble prices along.
    const aligned = (CLUB_PRICE_KEYS as readonly string[]).includes(key)
      ? await alignPricesToStars(key, stars).catch((e) => {
          console.error("[bot] price alignment failed:", e);
          return null;
        })
      : null;
    // Plain text (no parse_mode): escaping here would show "&amp;" literally.
    // Above one invoice's limit guests pay this plan in several Stars payments.
    const parts = aligned ? splitStars(stars).length : 1;
    await ctx.reply(
      (aligned
        ? `✅ ${key} = ${value} ⭐\nUSDT/USDC: ${aligned.usd} $` +
          (aligned.rub ? ` · рубли: ${aligned.rub}` : " · рубли не изменены (нет курса)")
        : `✅ ${key} = ${value}`) +
        (parts > 1
          ? `\nЗвёздами гость заплатит в ${fmtParts(parts)}: Telegram принимает до ` +
            `${STARS_INVOICE_MAX} ⭐ за один счёт.`
          : ""),
    );
  });

  // Managers: /staff (owner), invitation links handled in /start above.
  registerStaff(bot);

  // Loyalty status and personal invitation link: /bonus.
  registerLoyalty(bot, { webAppUrl: WEBAPP_URL });

  // Guest reviews after a closed request, and their moderation. First, so a
  // reply to the review prompt is never mistaken for admin input (owners test
  // the flow from their own account).
  registerReviews(bot, { isAdmin });
  registerStoplist(bot, { isAdmin });

  // Client ⇄ manager conversation through the bot (admin replies and guest
  // messages); before the menu so a reply to a relayed message is never taken
  // as menu input.
  registerRelay(bot, {
    isAdmin,
    canAnswer: async (id) => {
      if (isAdmin(id) && hasPerm(id!, "leads")) return true;
      // A manager can receive a card while this process is between staff
      // refreshes (or after a rolling restart). Refresh once on demand so a
      // legitimate Reply is not misrouted to the concierge.
      if (!id || !dbAvailable()) return false;
      await refreshStaff().catch((e) => console.warn("[bot] staff refresh for reply failed:", e));
      return isAdmin(id) && hasPerm(id, "leads");
    },
    webAppUrl: WEBAPP_URL,
    // Telegram sends reply-keyboard taps as message:text. Keep the relay
    // boundary defensive even if a menu handler is reordered or unavailable.
    controlTexts,
  });
  if (primary) startTaskReminders(bot, WEBAPP_URL);
  // Button menu first: its pending-input handler must see admin text before intake.
  registerAdminMenu(bot, menuOptions);
  // Owners: /backup and the admin-menu button make the database copy now.
  registerBackup(bot);
  registerUsernames(bot);
  // Forwarded channel posts / photos / albums → profile preview → publish.
  // Adding profiles by forwarding a post: only admins allowed to manage profiles.
  registerProfileIntake(bot, {
    isAdmin: (id) => isAdmin(id) && hasPerm(id, "profiles"),
    webAppUrl: WEBAPP_URL,
    onPrompt: cancelMenuPrompt,
  });

  // Paid private catalogue (Telegram Stars): /premium, invoices, payments, refunds.
  registerClub(bot, { isAdmin, webAppUrl: WEBAPP_URL });
  // Three useful messages over three days for people who haven't written yet.
  registerWelcome(bot, { webAppUrl: WEBAPP_URL, isAdmin });
  // Link stats are "stats" and offering alternatives answers a guest
  // ("leads"), as the same actions in the panel.
  registerSources(bot, { isAdmin: (id) => isAdmin(id) && hasPerm(id!, "stats") });
  registerAlternatives(bot, { isAdmin: (id) => isAdmin(id) && hasPerm(id!, "leads") });
  registerProfileAlerts(bot);
  if (primary) {
    startProfileAlerts(bot.api, WEBAPP_URL);
    startFormFollowups(bot.api, WEBAPP_URL);
    startWinback(bot.api, WEBAPP_URL);
    startWarmSignals(bot.api, WEBAPP_URL);
    startWelcomeSeries(bot.api, WEBAPP_URL);
    startBroadcastWorker(bot.api, WEBAPP_URL);
    startVanishSweep(bot.api);
    startModelAgent(bot.api);
    startModelWeekly(bot.api, WEBAPP_URL);
    startBirthdays(bot.api, WEBAPP_URL);
    startForesight(bot.api);
    startRepeatReminders(bot.api);
    startScheduledPosts(bot.api, () => (bot.isInited() ? bot.botInfo.username : ""), WEBAPP_URL);
    startAiContent(bot.api, WEBAPP_URL);
    startAiDuty(bot.api);
  }

  // Without a database there is no dialog archive: plain text from non-admins
  // gets a polite pointer to the Mini App instead of being relayed.
  // Photos, voice notes, stickers and the like too: they used to get silence.
  bot.on("message", async (ctx, next) => {
    const m = ctx.message;
    if (m.text?.startsWith("/") || ctx.chat.type !== "private" || !isGuestContent(m)) return next();
    if (isAdmin(ctx.from?.id)) return;
    const locale = localeOf(ctx);
    await replyWithWebAppFallback(ctx, nonAdminHint(locale), {
      reply_markup: guestAppKeyboard(locale, WEBAPP_URL),
    });
  });

  // Buttons under the new-user alert: take, greet, remind, black list.
  registerNewUserActions(bot, {
    canAct: (id) => isAdmin(id) && hasPerm(id!, "leads"),
    webAppUrl: WEBAPP_URL,
  });

  // «🚫 Гость заблокировал бота» under a request: explains why there is no
  // «Ответить от бота» and when the mark goes away.
  bot.callbackQuery(/^lead:blk:([0-9a-f-]{36})$/, async (ctx) => {
    if (!isAdmin(ctx.from?.id)) return ctx.answerCallbackQuery();
    const id = ctx.match[1];
    const text = await recheckLeadBlockCard(
      () => leadGuestBlockObservation(id, ctx.me.id),
      async () => {
        const lead = await getLeadById(id);
        if (!lead) return false;
        await ctx.editMessageReplyMarkup({
          reply_markup: leadKeyboard(lead.id, lead.status, clientChatUrl(lead), !!lead.tg_user_id),
        });
        return true;
      },
      guestBlockedAlert,
    );
    await ctx.answerCallbackQuery({ text, show_alert: true });
  });

  // Lead status buttons attached to every new-inquiry notification.
  bot.callbackQuery(/^lead:(new|in_progress|closed|lost):([0-9a-f-]{36})$/, async (ctx) => {
    // Re-checked on every tap: the card outlives a right the owner took away.
    if (!isAdmin(ctx.from?.id) || !hasPerm(ctx.from.id, "leads")) {
      await ctx.answerCallbackQuery({ text: "Недостаточно прав." });
      return;
    }
    if (!dbAvailable()) {
      await ctx.answerCallbackQuery({ text: "БД не подключена." });
      return;
    }
    const [, status, id] = ctx.match as RegExpMatchArray;
    const lead = await getLeadById(id);
    if (!lead) {
      await ctx.answerCallbackQuery({ text: "Заявка не найдена (удалена?)." });
      return;
    }
    const who = ctx.from.username ? "@" + ctx.from.username : ctx.from.first_name;
    // "lost" is a closed request that fell through.
    await changeLeadStatus(
      id,
      (status === "lost" ? "closed" : status) as LeadStatus,
      who,
      status === "lost" ? "lost" : "done",
    );
    await ctx.answerCallbackQuery({ text: `Статус: ${LEAD_STATUS_LABEL[status]}` });
    const msg = ctx.callbackQuery.message;
    const base = (msg && "text" in msg ? msg.text : "") || "";
    // Keep the original card, replacing only the trailing status line we added
    // (the last line: a guest's comment may itself contain "Статус: …").
    const body = base.replace(/\n\nСтатус: [^\n]*$/, "");
    // Telegram returns the text without markup, so carry its formatting over
    // as entities (offsets are unchanged: only the tail was cut).
    const entities = (msg && "entities" in msg ? msg.entities : undefined)?.filter(
      (e) => e.offset + e.length <= body.length,
    );
    try {
      await ctx.editMessageText(
        `${body}\n\nСтатус: ${LEAD_STATUS_LABEL[status]} · ${who || "админ"}`,
        {
          entities,
          reply_markup: leadKeyboard(
            id,
            status,
            clientChatUrl(lead),
            !!lead.tg_user_id,
            !!(await leadGuestBlockedAt(id, ctx.me.id)),
          ),
        },
      );
    } catch (e) {
      // "message is not modified" and similar are harmless.
      console.warn("[bot] lead card edit skipped:", (e as Error).message);
    }
  });

  bot.command("leads", async (ctx, next) => {
    if (!isAdmin(ctx.from?.id)) return next();
    if (!hasPerm(ctx.from!.id, "leads")) return ctx.reply("Нет прав на это действие.");
    if (!dbAvailable()) return ctx.reply("БД не подключена (DATABASE_URL).");
    const open = (await listLeads(100)).filter((l) => l.status !== "closed").slice(0, 20);
    if (!open.length) return ctx.reply("Открытых заявок нет. 🎉");
    const lines = open.map(
      (l) =>
        `${l.status === "new" ? "🆕" : "🟡"} <b>${esc(l.name)}</b>, ${esc(l.city)} — ` +
        `${esc(l.contact)}${l.profile_name ? ` · ${esc(l.profile_name)}` : ""}`,
    );
    const kb = new InlineKeyboard();
    if (WEBAPP_URL) kb.webApp("Все заявки в админке", `${WEBAPP_URL}/admin`);
    await replyWithWebAppFallback(
      ctx,
      [`<b>Открытые заявки (${open.length})</b>`, ...lines].join("\n"),
      {
        parse_mode: "HTML",
        reply_markup: kb.inline_keyboard.length ? kb : undefined,
      },
    );
  });

  // Inquiries sent from the Mini App via WebApp.sendData arrive here as a
  // web_app_data service message. Without this handler every booking request
  // was silently dropped: this is the core "the site does nothing" bug.
  bot.on("message:web_app_data", async (ctx) => {
    await handleWebAppData(ctx);
  });

  // A command no handler claimed (a typo, /stop outside a model chat, /cancel
  // with nothing to cancel): answer instead of staying silent.
  bot.on("message:text", async (ctx) => {
    const text = ctx.message.text ?? "";
    if (ctx.chat.type !== "private" || !text.startsWith("/")) return;
    const command = text.split(/\s/, 1)[0];
    await ctx.reply(unknownCommandText(localeOf(ctx), command, isAdmin(ctx.from?.id)));
  });

  // Any button no handler claimed (an old message after a deploy, a stale
  // draft, crafted data) still gets an answer: no endless spinner.
  // The guest is told the button is out of date and how to get a fresh menu.
  bot.on("callback_query", async (ctx) => {
    const text = FAILURE_TEXT[fallbackLocale(ctx.from?.language_code)].stale;
    await ctx.answerCallbackQuery({ text }).catch(() => {});
  });

  const onBotError = (err: BotError) => {
    const e = err.error;
    // The person stopped the bot: nothing failed on our side. The status is
    // already marked by deliveryStatus; no apology (it can't be delivered) and
    // no «last error» on /status, where it used to look like a crash.
    if (isBotBlockedError(e)) {
      console.info(`[bot] user ${err.ctx.chat?.id ?? "?"} has blocked the bot — skipped`);
      return;
    }
    recordBotError(e);
    // A handler that failed: stop a button's spinner, answer a pending payment
    // check, and tell the person it didn't work instead of leaving silence.
    // (Telegram rejects a second answer, which is harmless and ignored.)
    void apologizeForFailure(err.ctx, e);
    if (e instanceof GrammyError) {
      console.error(`[bot] API error (${e.error_code}):`, e.description);
      // 409 Conflict surfaces here (not as a bot.start() rejection) when the
      // getUpdates loop collides with another consumer of this token.
      if (e.error_code === 409) {
        console.error(
          "[bot] 409 Conflict — another process is polling this BOT_TOKEN. " +
            "Run exactly ONE replica (Railway: set replicas = 1) and make sure " +
            "no webhook is set for this token.",
        );
      }
    } else if (e instanceof HttpError) {
      console.error("[bot] network error:", e);
    } else {
      reportError("bot", e);
    }
  };
  bot.catch(onBotError);
  // Chats are handled side by side, each one in order (see concurrency.ts).
  return runChatsConcurrently(bot, onBotError);
}

// The "/" menu in Telegram: guests see only /start; admins also get /menu.
// Every admin action itself is a button, so nothing else is listed.
async function setCommandMenu(b: Bot): Promise<void> {
  // The button left of the message field opens the app WITH signed user data
  // (unlike a reply-keyboard button), so the guest is recognised everywhere.
  if (WEBAPP_URL) {
    await b.api
      .setChatMenuButton({
        menu_button: { type: "web_app", text: MENU_BUTTON_LABEL.ru, web_app: { url: WEBAPP_URL } },
      })
      .catch((e) => console.warn("[bot] setChatMenuButton failed:", (e as Error).message));
  }
  try {
    await b.api.setMyCommands([
      { command: "start", description: `Открыть ${BRAND.name}` },
      { command: "menu", description: "Меню" },
      { command: "evening", description: "Вечер одной фразой" },
      { command: "role", description: "Сменить сценарий" },
      { command: "browse", description: "Анкеты с фото прямо в чате" },
      { command: "help", description: "Что умеет бот" },
      { command: "premium", description: "Закрытый каталог" },
      { command: "chats", description: "Мои чаты с моделями" },
      { command: "stop", description: "Выйти из чата с моделью" },
      { command: "bonus", description: "Мой статус и приглашение для друга" },
      { command: "gift", description: "Подарить доступ к закрытому каталогу" },
      { command: "join", description: "Разместить анкету (модели и агентства)" },
      { command: "my", description: "Мои анкеты" },
      { command: "agent", description: "Мой агент (для моделей)" },
      { command: "paysupport", description: "Поддержка по оплате" },
      { command: "check", description: "Проверить, что это действительно мы" },
      { command: "profile", description: "Мой профиль" },
      { command: "news", description: "Сообщать о новых анкетах" },
      { command: "signs", description: "Язык без слов: заказ одним стикером" },
      { command: "vanish", description: "Исчезающий чат" },
      { command: "quiet", description: "Тихие уведомления" },
    ]);
    // Guests with an English Telegram see the same menu in English.
    await b.api.setMyCommands(
      [
        { command: "start", description: `Open ${BRAND.name}` },
        { command: "menu", description: "Menu" },
        { command: "role", description: "Change your path" },
        { command: "browse", description: "Profiles with photos right in the chat" },
        { command: "help", description: "What this bot can do" },
        { command: "premium", description: "Private catalogue" },
        { command: "chats", description: "My chats with models" },
        { command: "stop", description: "Leave a model chat" },
        { command: "bonus", description: "My status and a friend invitation" },
        { command: "gift", description: "Give access as a gift" },
        { command: "join", description: "Submit a profile (models and agencies)" },
        { command: "my", description: "My profiles" },
        { command: "evening", description: "An evening in one sentence" },
        { command: "paysupport", description: "Payment support" },
        { command: "check", description: "Verify it is really us" },
        { command: "profile", description: "My profile" },
        { command: "news", description: "Alert me about new profiles" },
        { command: "signs", description: "Order with one sticker, no words" },
        { command: "vanish", description: "Vanishing chat" },
        { command: "quiet", description: "Quiet notifications" },
      ],
      { language_code: "en" },
    );
    // …and in Arabic: before, an Arabic Telegram showed the Russian list.
    await b.api.setMyCommands(
      [
        { command: "start", description: `افتح ${BRAND.name}` },
        { command: "menu", description: "القائمة" },
        { command: "role", description: "تغيير المسار" },
        { command: "browse", description: "ملفات بالصور هنا في المحادثة" },
        { command: "help", description: "ما يستطيعه البوت" },
        { command: "premium", description: "الكتالوج الخاص" },
        { command: "chats", description: "محادثاتي مع العارضات" },
        { command: "stop", description: "الخروج من محادثة العارضة" },
        { command: "bonus", description: "مستواي ودعوة لصديق" },
        { command: "gift", description: "أهدِ الوصول" },
        { command: "join", description: "إضافة ملف (للعارضات والوكالات)" },
        { command: "my", description: "ملفاتي" },
        { command: "evening", description: "أمسية بجملة واحدة" },
        { command: "paysupport", description: "دعم الدفع" },
        { command: "check", description: "تحقّق من أنه نحن فعلًا" },
        { command: "profile", description: "ملفي الشخصي" },
        { command: "news", description: "أخبروني بالملفات الجديدة" },
        { command: "signs", description: "اطلب بملصق واحد بلا كلمات" },
        { command: "vanish", description: "المحادثة المختفية" },
        { command: "quiet", description: "إشعارات صامتة" },
      ],
      { language_code: "ar" },
    );
  } catch (e) {
    console.warn("[bot] setMyCommands failed:", (e as Error).message);
  }
  // Owners only: managers are loaded from the DB later and get a list that
  // matches their rights when they join (see staff.ts).
  for (const id of ownerIds()) {
    await b.api
      .setMyCommands(
        [
          { command: "menu", description: "Админ-меню" },
          { command: "inbox", description: "Входящие: кто ждёт ответа" },
          { command: "start", description: `Открыть ${BRAND.name}` },
          { command: "status", description: "Состояние бота" },
          { command: "help", description: "Справка по админке" },
          { command: "premium", description: "Закрытый каталог: оплаты" },
          { command: "promo", description: "Промокоды на закрытый каталог" },
          { command: "members", description: "Закрытый каталог: у кого доступ" },
          { command: "listings", description: "Размещение анкет: модерация и оплаты" },
          { command: "sources", description: "Откуда пришли люди и ссылки для рекламы" },
          { command: "staff", description: "Менеджеры и их права" },
          { command: "launch", description: "Готовность к запуску" },
          { command: "backup", description: "Резервная копия базы сейчас" },
        ],
        { scope: { type: "chat", chat_id: id } },
      )
      // Non-fatal: e.g. an admin who has never opened the bot has no chat yet.
      .catch((e) => console.warn(`[bot] setMyCommands for ${id} failed:`, (e as Error).message));
  }
}

// Clear any webhook (a set webhook makes getUpdates fail with 409) and start
// long polling. Logs loudly on failure without crashing the HTTP server.
async function launchPolling(b: Bot, staffReady?: Promise<unknown>): Promise<void> {
  try {
    // Do not accept manager updates until the first staff snapshot is ready.
    // Otherwise a newly invited manager is treated as a guest and their
    // controls/replies can be routed to the concierge during startup.
    await staffReady;
    // If a webhook is configured, bot.start() (getUpdates) fails with 409.
    // Deleting it first is the single most common fix for "bot won't start".
    // Pending updates are kept: messages guests sent during a redeploy are
    // answered once the new process is up instead of being thrown away.
    await b.api.deleteWebhook();
    console.log("[bot] webhook cleared — starting long polling…");
  } catch (e) {
    // Non-fatal: continue to bot.start(), which will report the real problem.
    console.error("[bot] deleteWebhook failed (continuing to start anyway):", e);
    recordBotError(e);
  }

  const outage = pollingOutage();
  for (let attempt = 0; !stopping; attempt++) {
    try {
      await b.start({
        // chat_member is off by default; «Пропуск по списку» counts who left.
        allowed_updates: [...API_CONSTANTS.DEFAULT_UPDATE_TYPES, "chat_member"],
        onStart: (info) => {
          attempt = 0;
          markStatus({
            polling: true,
            conflict: false,
            username: info.username,
            pollingSince: new Date().toISOString(),
          });
          console.log(`[bot] @${info.username} started (long polling).`);
        },
      });
      // bot.start() resolves only when polling stops (bot.stop() on shutdown).
      markStatus({ polling: false });
      console.log("[bot] long polling stopped.");
      return;
    } catch (e) {
      markStatus({ polling: false, conflict: isConflict(e) });
      if (isConflict(e)) recordConflict();
      recordBotError(e);
      const delay = pollingRetryDelay(e, attempt);
      if (delay !== null && !stopping && outage.failed()) {
        // reportError rate-limits itself; sendMessage works during a 409.
        reportError(
          "bot-polling",
          isConflict(e)
            ? new Error(
                "409 Conflict for 3+ min: another process polls this BOT_TOKEN " +
                  "(old deploy, preview or local copy), so some guests' messages go there.",
              )
            : e,
        );
      }
      if (delay === null || stopping) {
        console.error("[bot] FAILED to start long polling (BOT_TOKEN rejected?):", e);
        return;
      }
      console.error(
        isConflict(e)
          ? `[bot] 409 Conflict — another process polls this BOT_TOKEN (normal for a few ` +
              `seconds during a redeploy). Retrying in ${delay / 1000}s.`
          : `[bot] long polling failed, retrying in ${delay / 1000}s:`,
        isConflict(e) ? "" : e,
      );
      await new Promise((r) => setTimeout(r, delay).unref?.());
    }
  }
}

let stopping = false;

/**
 * Stop polling on shutdown so the next deploy's process takes over at once
 * (Telegram allows one poller per token) and the update offset is saved.
 */
export async function stopBot(): Promise<void> {
  stopping = true;
  const running = liveBot.__trumpCurvesBot;
  if (!running?.isRunning()) return;
  try {
    await running.stop();
    console.log("[bot] polling stopped for shutdown.");
    // Let replies already in progress finish (shutdown gives the bot 2 s).
    const scheduler = liveBot.__trumpCurvesScheduler;
    if (scheduler && scheduler.pending() > 0) {
      const drained = await scheduler.drain(1_500);
      if (!drained)
        console.warn(`[bot] ${scheduler.pending()} update(s) still running at shutdown`);
    }
  } catch (e) {
    console.error("[bot] stop failed:", e);
  }
}

// ---- inquiries (Mini App → bot, legacy WebApp.sendData path) ----

const WEB_APP_DATA_TEXT = {
  ru: {
    invalid: "Не удалось обработать заявку. Откройте приложение и отправьте её ещё раз.",
    incomplete:
      "В заявке не хватает данных. Откройте приложение, проверьте поля и отправьте её снова.",
    failed:
      "Не удалось передать заявку. Попробуйте через пару минут или просто напишите консьержу сюда, в чат.",
  },
  en: {
    invalid: "We couldn't process the request. Please open the app and send it again.",
    incomplete:
      "The request is missing some details. Open the app, check the fields and send it again.",
    failed:
      "We couldn't pass the request on. Please try again in a couple of minutes or simply write to the concierge here.",
  },
  ar: {
    invalid: "تعذّرت معالجة الطلب. افتح التطبيق وأرسله مرة أخرى.",
    incomplete: "تنقص الطلب بعض البيانات. افتح التطبيق وتحقّق من الحقول وأرسله مجددًا.",
    failed: "تعذّر تمرير الطلب. حاول بعد دقيقتين أو اكتب إلى الكونسيرج هنا مباشرة.",
  },
} satisfies Record<BotLocale, Record<string, string>>;

async function handleWebAppData(ctx: any): Promise<void> {
  const raw = ctx.message?.web_app_data?.data;
  if (!raw) return;

  let json: unknown;
  try {
    json = JSON.parse(raw);
  } catch {
    console.error("[bot] web_app_data: invalid JSON payload");
    await ctx.reply(WEB_APP_DATA_TEXT[localeOf(ctx)].invalid);
    return;
  }

  if ((json as { type?: string } | null)?.type !== "inquiry") {
    console.log("[bot] web_app_data: ignored non-inquiry payload");
    return;
  }

  const parsed = inquirySchema.safeParse(json);
  if (!parsed.success) {
    await ctx.reply(WEB_APP_DATA_TEXT[localeOf(ctx)].incomplete);
    return;
  }

  const result = await deliverInquiry(parsed.data, ctx.from, "Mini App (кнопка /start)");
  await refreshAutoTexts();
  try {
    if (result.ok) {
      const receipt = await buildRequestReceipt("received", parsed.data);
      await ctx.reply(receipt.text, { parse_mode: "HTML", reply_markup: receipt.replyMarkup });
    } else {
      await ctx.reply(WEB_APP_DATA_TEXT[localeOf(ctx)].failed, { parse_mode: "HTML" });
    }
  } catch {
    /* the Mini App may already be closing — safe to ignore */
  }
}
