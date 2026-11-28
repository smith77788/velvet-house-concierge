import { InlineKeyboard, type Bot, type Context } from "grammy";
import { autopostTimesError } from "@/lib/autopost-cadence";
import { normalizeTrustedManagers, TRUSTED_MANAGERS_KEY } from "@/lib/trusted-managers";
import { cancelIntakePrompt, renderProfileCard, startProfileEdit } from "./intake";
import {
  dbAvailable,
  deleteProfile,
  getLeadById,
  getProfileById,
  getSettings,
  listLeads,
  listPhotos,
  listProfiles,
  setProfileTop,
  setSetting,
  updateProfile,
  type DBLead,
  type DBProfile,
  type LeadStatus,
} from "@/server/db";
import {
  changeLeadStatus,
  escapeHtml as esc,
  guestLocale,
  LEAD_STATUS_LABEL,
} from "@/server/inquiry";
import { guestMenuReplyKeyboard } from "./guest-menu";
import { deletePhotoFiles } from "@/server/uploads";
import { CITIES } from "@/lib/cities";
import { BRAND } from "@/lib/site";
import type { DictKey } from "@/lib/locales/ru";
import {
  EDITABLE_LOCALES,
  TEXT_SECTIONS,
  contentFromSettings,
  isDictKey,
  keysInSection,
  sectionOf,
  textSettingKey,
  type EditableLocale,
} from "@/lib/site-content";
import { defaultText } from "@/lib/site-content-defaults";
import { recordBotError } from "./status";
import { unreadInbox } from "@/server/crm-plus";
import { permsOf } from "@/server/telegram-auth";
import { STAFF_PERMS, type StaffPerm } from "@/lib/staff-perms";
import {
  announceProfile,
  channelChatId,
  hasChannelPost,
  retractAnnouncement,
  retractOrAlert,
} from "@/server/channel";
import { isTopNow } from "@/lib/profile-top";
import { LISTING_PRODUCTS, publishBlocker } from "@/server/listings";
import { PRODUCT_LABEL } from "@/server/listing-actions";
import { AVAILABILITY_RU } from "@/lib/profile-format";
import { LEVELS, perksKey } from "@/lib/loyalty-levels";
import { adminIllustrationUrl, showAdminIllustration } from "./admin-illustration";

// Button-driven admin menu: everything an admin does in the bot (profiles,
// leads, contacts, status) is reachable by tapping, without typing commands.
// One menu message is edited in place as the admin navigates.
//
// Callback data: "m:<screen>[:<arg>…]", always under Telegram's 64-byte limit.

export const MENU_BUTTON = "⚙️ Админ-меню";

/** The admin button pressed by someone who is no longer an admin. */
export const ADMIN_BUTTON_GONE = {
  ru: "Админ-меню вам больше недоступно. Меню бота — кнопкой «☰ Меню» внизу.",
  en: "The admin menu is no longer available to you. The bot menu is the «☰ Menu» button below.",
  ar: "لم تعد قائمة الإدارة متاحة لك. قائمة البوت في زر «☰ القائمة» أدناه.",
} as const;

export type MenuOptions = {
  isAdmin: (id?: number) => boolean;
  /** Owners (ADMIN_IDS) see settings, texts and payments; managers do not. */
  isOwner?: (id?: number) => boolean;
  webAppUrl: string;
  statusText: () => Promise<string>;
};

const PAGE = 8;
const UUID = "[0-9a-f-]{36}";

const SETTING_GROUPS = {
  c: {
    title: "Контакты",
    note: "Основные контакты видны клиентам. Дополнительные доверенные контакты используются для проверки подлинности.",
  },
  b: { title: "Бренд", note: "Название и слоган в шапке, подвале и текстах сайта." },
  o: {
    title: "Каналы",
    note:
      "Откуда бот принимает пересланные анкеты и куда публикует новые. " +
      "Для публикации добавьте бота администратором информационного канала.",
  },
  l: {
    title: "Привилегии гостей",
    note:
      "Что получает гость каждого статуса. Статус растёт с выполненными запросами и " +
      "рекомендациями друзей (/bonus в боте, страница «Привилегии» на сайте). " +
      "Пусто — стандартный текст.",
  },
  a: {
    title: "🤖 ИИ-сотрудник: имя, правила, модели",
    note:
      "Как ИИ-сотрудник себя называет, правила своими словами (например «в Дубае только " +
      "ужины», «не обещай свободных на сегодня»), дневной лимит запросов и названия моделей. " +
      "Ключи моделей задаются в переменных Railway.",
  },
  p: {
    title: "Цены размещения анкет",
    note:
      "Сколько звёзд платят модели и агентства за показ анкеты и место в топе. " +
      "Целое число; пустое значение — цена по умолчанию.",
  },
} as const;
type SettingGroup = keyof typeof SETTING_GROUPS;

const SETTING_KEYS: Record<string, { label: string; hint: string; group: SettingGroup }> = {
  [TRUSTED_MANAGERS_KEY]: {
    label: "Доверенные контакты менеджеров",
    hint: "весь список контактов, по одному на строке: @username, ссылка t.me, телефон с кодом страны или email. До 50 контактов. Новый список заменит прежний; удалённые контакты перестанут проходить проверку, если не указаны в основных контактах агентства",
    group: "c",
  },
  telegram: {
    label: "Telegram",
    hint: "логин менеджера, например @trumpcurves_manager",
    group: "c",
  },
  whatsapp: {
    label: "WhatsApp",
    hint: "номер в международном формате, например +971501234567",
    group: "c",
  },
  phone: { label: "Телефон", hint: "номер для звонков", group: "c" },
  email: { label: "Email", hint: "адрес почты", group: "c" },
  hours: { label: "Часы работы", hint: "например «ежедневно 10:00–02:00»", group: "c" },
  brand_name: { label: "Название", hint: `например «${BRAND.name}»`, group: "b" },
  brand_tagline_ru: { label: "Слоган RU", hint: "одна фраза на русском", group: "b" },
  brand_tagline_en: { label: "Слоган EN", hint: "одна фраза на английском", group: "b" },
  source_channel: {
    label: "Канал анкет",
    hint: "@username канала, из которого принимать анкеты; «-» — принимать из любого",
    group: "o",
  },
  info_channel: {
    label: "Инфо-канал",
    hint: "@username канала, куда публиковать новые анкеты; «-» — не публиковать",
    group: "o",
  },
  audience_alert_channel: {
    label: "Канал уведомлений о новых участниках",
    hint: "@username или ID служебного канала -100…; сюда приходят новые пользователи бота и подписчики каналов, где бот — администратор. Добавьте основного бота админом с правом публикации; «-» — отключить",
    group: "o",
  },
  ai_staff_name: {
    label: "Имя",
    hint: "как ИИ-сотрудник себя называет, например «Ева»",
    group: "a",
  },
  ai_staff_rules: {
    label: "Правила",
    hint: "правила своими словами, до 2000 знаков; «-» — без особых правил",
    group: "a",
  },
  ai_staff_daily_calls: {
    label: "Лимит в день",
    hint: "сколько запросов к ИИ в день максимум, например 500; 0 — без лимита",
    group: "a",
  },
  ai_staff_gemini_models: {
    label: "Модели Gemini",
    hint: "через запятую, по очереди, например «gemini-3.8-flash, gemini-3.5-flash-lite»; «-» — по умолчанию",
    group: "a",
  },
  ai_staff_groq_models: {
    label: "Модели Groq",
    hint: "через запятую, например «llama-3.3-70b-versatile»; «-» — по умолчанию",
    group: "a",
  },
  ai_staff_claude_model: {
    label: "Модель Claude",
    hint: "например «claude-opus-5-5» или «claude-haiku-5-5»; «-» — по умолчанию",
    group: "a",
  },
  ai_staff_post_times: {
    label: "Автопилот: время постов (МСК)",
    hint: "через запятую, с интервалом минимум 2 часа, включая полночь; например «12:00, 19:30»; «0» — не публиковать; «-» — 01:00, 13:00, 19:00, 22:30",
    group: "a",
  },
  ai_staff_pay_details: {
    label: "Касса: реквизиты и условия предоплаты",
    hint: "карта/кошелёк и условия текстом — или фото QR-кода для оплаты (условия в подписи к фото); сумму и предоплату по цене анкеты ИИ подставит сам ({сумма}, {предоплата}); «-» — убрать и текст, и QR",
    group: "a",
  },
  ai_staff_pay_purpose: {
    label: "Касса: назначение платежа",
    hint: "что гость должен указать в назначении перевода, например «Оплата консультационных услуг»; гость скопирует его одним нажатием; «-» — не указывать",
    group: "a",
  },
  ai_staff_deposit_percent: {
    label: "Касса: предоплата, %",
    hint: "доля от стоимости по анкете, например «30»; пусто — гость платит всю сумму",
    group: "a",
  },
  ai_staff_guest_hours: {
    label: "Дежурный: когда писать гостям (МСК)",
    hint: "часы активности гостей, например «18-05» (через полночь можно); «0-24» — в любое время; «-» — круглосуточно",
    group: "a",
  },
  ai_staff_report_time: {
    label: "Дежурный: время отчёта (МСК)",
    hint: "например «18:00»; «0» — без отчёта; «-» — 18:00",
    group: "a",
  },
  ai_staff_signature: {
    label: "Подпись под постами",
    hint: "строка в конце каждого поста ИИ, например «Trump Curves · только для своих»; «-» — название · 18+",
    group: "a",
  },
  ...Object.fromEntries(
    LEVELS.map((l) => [
      perksKey(l.id),
      {
        label: l.name,
        hint: `привилегии статуса ${l.name} одной-двумя фразами (с ${l.min} выполненных запросов или рекомендаций); «-» — стандартный текст`,
        group: "l" as const,
      },
    ]),
  ),
  ...Object.fromEntries(
    LISTING_PRODUCTS.map((p) => [
      `listing_price_${p.id}`,
      {
        label: PRODUCT_LABEL[p.id],
        hint: `число звёзд, по умолчанию ${p.defaultStars}`,
        group: "p" as const,
      },
    ]),
  ),
};

/** What a typed value is for: a setting row, then which screen to return to. */
type Pending = {
  settingKey: string;
  label: string;
  back: { kind: "settings"; group: SettingGroup } | { kind: "text"; key: DictKey };
  promptId?: number;
  /** When the prompt was shown: an abandoned prompt must not swallow later text. */
  at?: number;
};

/** A prompt left unanswered this long no longer captures the admin's text. */
export const PROMPT_TTL_MS = 15 * 60 * 1000;

/** Admin id → value they are about to type. */
const awaiting = new Map<number, Pending>();
const PAY_DETAILS_KEY = "ai_staff_pay_details";
const PAY_QR_KEY = "ai_staff_pay_qr";
const PAY_QR_TEXT_KEY = "ai_staff_pay_qr_text";

export function cancelMenuPrompt(adminId: number): boolean {
  return awaiting.delete(adminId);
}

const NO_DB = "База данных не подключена (DATABASE_URL) — этот раздел недоступен.";
const back = (to = "m:home", label = "« Меню") => new InlineKeyboard().text(label, to);

// ---------- screens ----------

type Screen = { text: string; kb: InlineKeyboard; image?: string };

async function homeScreen(
  opts: MenuOptions,
  owner = true,
  perms: readonly StaffPerm[] = STAFF_PERMS,
): Promise<Screen> {
  const lines = ["<b>Админ-меню</b>"];
  const image = adminIllustrationUrl(opts.webAppUrl);
  const can = (p: StaffPerm) => owner || perms.includes(p);
  let profilesLabel = "📋 Анкеты";
  let leadsLabel = "📩 Заявки";
  let inboxLabel = "📥 Входящие";
  if (dbAvailable()) {
    try {
      const [profiles, leads, waiting] = await Promise.all([
        listProfiles(),
        listLeads(200),
        can("leads") ? unreadInbox(50).catch(() => []) : Promise.resolve([]),
      ]);
      inboxLabel += waiting.length ? ` · ждут ${waiting.length}` : " · все отвечены";
      const published = profiles.filter((p) => p.status === "published").length;
      const fresh = leads.filter((l) => l.status === "new").length;
      profilesLabel += ` (${profiles.length})`;
      if (fresh) leadsLabel += ` · новых ${fresh}`;
      if (can("profiles")) lines.push(`Анкет: ${profiles.length}, на сайте: ${published}`);
      if (can("leads")) lines.push(`Новых заявок: ${fresh}`);
    } catch (e) {
      console.error("[menu] home stats failed:", e);
      lines.push("Не удалось прочитать базу (см. /status).");
    }
  } else {
    lines.push("База данных не подключена — анкеты и заявки не сохраняются.");
  }
  if (can("profiles"))
    lines.push("", "Чтобы добавить анкету, просто перешлите сюда пост из канала.");
  if (!owner && !perms.length)
    lines.push(
      "",
      "Владелец пока не включил вам ни одного раздела. Попросите его выдать права в /staff.",
    );

  if (!owner) {
    // A manager sees only what the owner gave them.
    const kb = new InlineKeyboard();
    if (can("leads")) kb.text(inboxLabel, "inbox:list").row();
    if (can("leads")) kb.text("⚡ Быстрые ответы", "qr:menu").row();
    if (can("profiles")) kb.text(profilesLabel, "m:pl:0");
    if (can("leads")) kb.text(leadsLabel, "m:ll");
    kb.row();
    if (can("texts")) kb.text("📝 Тексты сайта", "m:tx");
    if (can("settings")) kb.text("☎️ Контакты", "m:st:c");
    kb.row().text("📊 Состояние бота", "m:status");
    if (can("profiles")) kb.text("❓ Как добавить анкету", "m:howto");
    if (can("placement")) kb.row().text("💫 Размещение анкет", "ls:menu");
    if (opts.webAppUrl) kb.row().webApp("🖥 Полная админка", `${opts.webAppUrl}/admin`);
    return { text: lines.join("\n"), kb, image };
  }
  const kb = new InlineKeyboard()
    .text(inboxLabel, "inbox:list")
    .row()
    .text("⚡ Быстрые ответы", "qr:menu")
    .row()
    .text(profilesLabel, "m:pl:0")
    .text(leadsLabel, "m:ll")
    .row();
  // Daily work first; everything set up once and rarely touched lives in
  // «⚙️ Настройки» so the home screen stays short on a phone.
  kb.text("💫 Размещение анкет", "ls:menu").text("🔒 Оплаты клуба", "club:stats").row();
  kb.text("⚙️ Настройки", "m:more");
  if (opts.webAppUrl) kb.row().webApp("🖥 Полная админка", `${opts.webAppUrl}/admin`);
  return { text: lines.join("\n"), kb, image };
}

/** The owner's rarely used settings, moved off the home screen. */
export function ownerSettingsScreen(webAppUrl = ""): Screen {
  const kb = new InlineKeyboard()
    .text("☎️ Контакты", "m:st:c")
    .text("🏷 Бренд", "m:st:b")
    .row()
    .text("📝 Тексты сайта", "m:tx")
    .text("📢 Каналы и уведомления", "m:st:o")
    .row()
    .text("📣 Посты для канала", "cp:list")
    .text("🤖 ИИ-сотрудник", "as:menu")
    .row()
    .text("📢 Рассылка всем", "bc:new")
    .text("👤 Пользователи", "usr:new")
    .row()
    .text("🪞 Зеркала", "mir:list")
    .row()
    .text("🎖 Привилегии гостей", "m:st:l")
    .text("💲 Цены размещения", "m:st:p")
    .row()
    .text("👥 Менеджеры", "sf:list")
    .text("💾 Резервная копия", "bk:now")
    .row()
    .text("📊 Состояние бота", "m:status")
    .text("❓ Как добавить анкету", "m:howto")
    .row()
    .text("« Меню", "m:home");
  return {
    text: "<b>⚙️ Настройки</b>\nТо, что настраивается один раз и меняется редко.",
    kb,
    image: adminIllustrationUrl(webAppUrl, "settings"),
  };
}

const cityRu = (slug: string) => CITIES.find((c) => c.slug === slug)?.ru ?? slug;

/** "12.10" — the day a top placement ends, in Moscow time. */
const formatDay = (iso: string) =>
  new Date(iso).toLocaleDateString("ru-RU", {
    day: "2-digit",
    month: "2-digit",
    timeZone: "Europe/Moscow",
  });

async function profileListScreen(page: number): Promise<Screen> {
  if (!dbAvailable()) return { text: NO_DB, kb: back() };
  const all = await listProfiles();
  if (!all.length) {
    return {
      text: "Анкет пока нет.\n\nПерешлите сюда пост с анкетой из канала — бот покажет карточку для проверки.",
      kb: back(),
    };
  }
  const pages = Math.ceil(all.length / PAGE);
  const p = Math.min(Math.max(page, 0), pages - 1);
  const kb = new InlineKeyboard();
  for (const pr of all.slice(p * PAGE, p * PAGE + PAGE)) {
    const mark =
      pr.status === "published" ? (isTopNow(pr) ? "🔝" : pr.featured ? "⭐" : "👁") : "🙈";
    kb.text(`${mark} ${pr.name}, ${pr.age} · ${cityRu(pr.city_slug)}`, `m:p:${pr.id}`).row();
  }
  if (pages > 1) {
    if (p > 0) kb.text("‹ Назад", `m:pl:${p - 1}`);
    kb.text(`${p + 1} / ${pages}`, `m:pl:${p}`);
    if (p < pages - 1) kb.text("Вперёд ›", `m:pl:${p + 1}`);
    kb.row();
  }
  kb.text("« Меню", "m:home");
  return {
    text: `<b>Анкеты (${all.length})</b>\n👁 на сайте · 🔝 в топе · ⭐ в избранном · 🙈 скрыта\n\nНажмите на анкету, чтобы управлять ею.`,
    kb,
  };
}

async function profileScreen(id: string, opts: MenuOptions): Promise<Screen> {
  if (!dbAvailable()) return { text: NO_DB, kb: back() };
  const p = await getProfileById(id);
  if (!p) return { text: "Анкета не найдена (удалена?).", kb: back("m:pl:0", "« К списку") };
  const photos = await listPhotos(id);
  const visible = p.status === "published";
  const top = isTopNow(p);
  const text = [
    renderProfileCard(toFields(p), 600),
    "",
    `<i>${visible ? (p.private ? "🔒 В закрытом (платном) каталоге" : "👁 На сайте и в приложении") : "🙈 Скрыта"} · фото: ${photos.length}</i>`,
    top ? `<i>🔝 В топе до ${formatDay(p.top_until!)}</i>` : null,
    hasChannelPost(p) ? "<i>📣 Опубликована в канале</i>" : null,
  ]
    .filter((x) => x !== null)
    .join("\n");
  const kb = new InlineKeyboard()
    .text(visible ? "🙈 Скрыть" : "👁 Показать на сайте", `m:pv:${id}`)
    .text(p.featured ? "☆ Убрать из избранного" : "⭐ В избранное", `m:pf:${id}`)
    .row()
    .text(p.private ? "🔓 В открытый каталог" : "🔒 В закрытый каталог", `m:pc:${id}`)
    .row();
  // Status guests see on the profile and filter by in the catalogue.
  for (const [a, label] of AVAILABILITY_BUTTONS)
    kb.text(p.availability === a ? `✓ ${label}` : label, `m:ps:${a}:${id}`);
  kb.row();
  if (top) kb.text("⬆️ Поднять первой", `m:pt:r:${id}`).text("✖️ Убрать из топа", `m:pt:0:${id}`);
  else kb.text("🔝 В топ на 7 дней", `m:pt:7:${id}`).text("🔝 На 30 дней", `m:pt:30:${id}`);
  kb.row();
  if (visible && !p.private && !hasChannelPost(p))
    kb.text("📣 Опубликовать в канале", `m:pa:${id}`).row();
  kb.text("✏️ Редактировать анкету", `m:pe:${id}`).text("🗑 Удалить", `m:pd:${id}`).row();
  if (opts.webAppUrl) {
    kb.webApp(
      "✏️ Изменить в приложении",
      `${opts.webAppUrl}/admin?tab=profiles&profile=${encodeURIComponent(id)}`,
    ).row();
    kb.webApp("👁 Открыть анкету", `${opts.webAppUrl}/profiles/${id}`).row();
  }
  kb.text("« К списку", "m:pl:0");
  return { text, kb };
}

function toFields(p: DBProfile) {
  return {
    name: p.name,
    age: p.age,
    citySlug: p.city_slug,
    languages: p.languages ?? [],
    interests: p.interests ?? [],
    heightCm: p.height_cm,
    availability: p.availability,
    travelAvailable: p.travel_available,
    featured: p.featured,
    shortIntro: p.short_intro ?? "",
    bio: p.bio ?? "",
  };
}

const AVAILABILITY_BUTTONS: [DBProfile["availability"], string][] = [
  ["available", "🟢 Свободна"],
  ["limited", "🟡 По записи"],
  ["unavailable", "🔴 Занята"],
];

const LEAD_ICON: Record<string, string> = { new: "🆕", in_progress: "🟡", closed: "✅" };

async function leadListScreen(showClosed: boolean): Promise<Screen> {
  if (!dbAvailable()) return { text: NO_DB, kb: back() };
  const all = await listLeads(100);
  const list = all.filter((l) => showClosed || l.status !== "closed").slice(0, 15);
  const kb = new InlineKeyboard();
  for (const l of list) {
    const who = l.profile_name ? ` → ${l.profile_name}` : "";
    kb.text(
      `${LEAD_ICON[l.status] ?? "•"} ${l.name || "Без имени"}, ${l.city}${who}`,
      `m:l:${l.id}`,
    ).row();
  }
  kb.text(showClosed ? "Только открытые" : "Показать и закрытые", showClosed ? "m:ll" : "m:lla")
    .row()
    .text("« Меню", "m:home");
  const title = showClosed ? "Последние заявки" : "Открытые заявки";
  const empty = showClosed ? "Заявок пока нет." : "Открытых заявок нет. 🎉";
  return {
    text: list.length
      ? `<b>${title} (${list.length})</b>\n🆕 новая · 🟡 в работе · ✅ закрыта`
      : empty,
    kb,
  };
}

function leadCard(l: DBLead): string {
  return [
    `${LEAD_ICON[l.status] ?? ""} <b>Заявка</b> · ${esc(LEAD_STATUS_LABEL[l.status] ?? l.status)}`,
    "",
    l.profile_name ? `Анкета: <b>${esc(l.profile_name)}</b>` : null,
    `Имя: <b>${esc(l.name || "—")}</b>`,
    `Город: ${esc(l.city || "—")}`,
    l.date ? `Дата: ${esc(l.date)}` : null,
    l.duration ? `Формат: ${esc(l.duration)}` : null,
    l.language ? `Язык: ${esc(l.language)}` : null,
    `Связь: ${esc(l.method || "—")} — <b>${esc(l.contact || "—")}</b>`,
    l.notes ? `\nКомментарий:\n${esc(l.notes)}` : null,
    l.tg_username ? `\nTelegram: @${esc(l.tg_username)}` : null,
    `\n<i>${new Date(l.created_at).toLocaleString("ru-RU", { timeZone: "Europe/Moscow" })} МСК</i>`,
  ]
    .filter((x) => x !== null)
    .join("\n");
}

async function leadScreen(id: string): Promise<Screen> {
  if (!dbAvailable()) return { text: NO_DB, kb: back() };
  const l = await getLeadById(id);
  if (!l) return { text: "Заявка не найдена (удалена?).", kb: back("m:ll", "« К заявкам") };
  const kb = new InlineKeyboard();
  if (l.status === "new") kb.text("🟡 В работу", `m:ls:in_progress:${id}`);
  if (l.status !== "closed")
    kb.row()
      .text("✅ Состоялась", `m:ls:closed:${id}`)
      .text("✖ Не договорились", `m:ls:lost:${id}`);
  else kb.text("↩︎ Вернуть в новые", `m:ls:new:${id}`);
  if (l.tg_username) kb.row().url("✉️ Написать в Telegram", `https://t.me/${l.tg_username}`);
  kb.row().text("« К заявкам", "m:ll");
  return { text: leadCard(l), kb };
}

async function settingsScreen(group: SettingGroup): Promise<Screen> {
  if (!dbAvailable()) return { text: NO_DB, kb: back() };
  const s = await getSettings();
  const g = SETTING_GROUPS[group];
  const lines = [`<b>${g.title}</b>`, g.note, ""];
  const kb = new InlineKeyboard();
  const keys = Object.keys(SETTING_KEYS).filter((k) => SETTING_KEYS[k].group === group);
  keys.forEach((k, i) => {
    const v = s[k]?.trim();
    // Shortened: long perks texts must not push the screen past 4096 characters.
    lines.push(`${SETTING_KEYS[k].label}: ${v ? `<b>${esc(short(v, 400))}</b>` : "—"}`);
    kb.text(`✏️ ${SETTING_KEYS[k].label}`, `m:se:${k}`);
    if (i % 2 === 1) kb.row();
  });
  lines.push("", "Нажмите на поле, чтобы изменить его.");
  if (group === "a") kb.row().text("« ИИ-сотрудник", "as:menu");
  else kb.row().text("« Меню", "m:home");
  return { text: lines.join("\n"), kb };
}

const short = (s: string, n = 34) => (s.length > n ? s.slice(0, n - 1).trimEnd() + "…" : s);

function textSectionsScreen(): Screen {
  const kb = new InlineKeyboard();
  TEXT_SECTIONS.forEach((sec, i) => {
    kb.text(sec.label, `m:ts:${sec.id}:0`);
    if (i % 2 === 1) kb.row();
  });
  kb.row().text("« Меню", "m:home");
  return {
    text: "<b>Тексты сайта</b>\nВыберите раздел. Любой текст сайта и приложения можно заменить на свой, на русском и английском. ✏️ — уже изменён.",
    kb,
  };
}

async function textListScreen(section: string, page: number): Promise<Screen> {
  if (!dbAvailable()) return { text: NO_DB, kb: back("m:tx", "« К разделам") };
  const content = contentFromSettings(await getSettings());
  const keys = keysInSection(section);
  const pages = Math.max(1, Math.ceil(keys.length / PAGE));
  const p = Math.min(Math.max(page, 0), pages - 1);
  const kb = new InlineKeyboard();
  for (const k of keys.slice(p * PAGE, p * PAGE + PAGE)) {
    const own = content.texts.ru[k] ?? content.texts.en[k];
    kb.text(
      `${own ? "✏️ " : ""}${short(content.texts.ru[k] ?? defaultText("ru", k))}`,
      `m:tk:${k}`,
    ).row();
  }
  if (pages > 1) {
    if (p > 0) kb.text("‹ Назад", `m:ts:${section}:${p - 1}`);
    kb.text(`${p + 1} / ${pages}`, `m:ts:${section}:${p}`);
    if (p < pages - 1) kb.text("Вперёд ›", `m:ts:${section}:${p + 1}`);
    kb.row();
  }
  kb.text("« К разделам", "m:tx");
  const label = TEXT_SECTIONS.find((x) => x.id === section)?.label ?? section;
  return { text: `<b>Тексты: ${esc(label)}</b>\nНажмите на текст, чтобы изменить его.`, kb };
}

async function textKeyScreen(key: DictKey): Promise<Screen> {
  if (!dbAvailable()) return { text: NO_DB, kb: back("m:tx", "« К разделам") };
  const content = contentFromSettings(await getSettings());
  const lines = ["<b>Текст на сайте</b>", ""];
  for (const l of EDITABLE_LOCALES) {
    const own = content.texts[l][key];
    lines.push(
      `<b>${l === "ru" ? "Русский" : "English"}</b>${own ? " · изменён" : ""}`,
      esc(own ?? defaultText(l, key)),
      "",
    );
  }
  const kb = new InlineKeyboard()
    .text("✏️ Русский", `m:te:ru:${key}`)
    .text("✏️ English", `m:te:en:${key}`);
  if (content.texts.ru[key] || content.texts.en[key])
    kb.row().text("↩︎ Вернуть исходный", `m:tr:${key}`);
  kb.row().text("« К разделу", `m:ts:${sectionOf(key)}:0`);
  return { text: lines.join("\n"), kb };
}

function howtoScreen(): Screen {
  return {
    text: [
      "<b>Как добавить анкету</b>",
      "",
      "1. Откройте пост с анкетой в канале.",
      "2. Перешлите его сюда целиком: текст, фото или альбом.",
      "3. Бот покажет карточку в едином формате. Проверьте её.",
      "4. Нажмите <b>✅ Опубликовать</b>, или <b>✏️ Изменить</b>, чтобы поправить любое поле кнопками.",
      "",
      "Эмодзи, контакты, цены и параметры бот уберёт сам. Повторная пересылка того же поста обновит анкету, а не создаст дубль. Младше 18 лет публикация запрещена.",
    ].join("\n"),
    kb: back(),
  };
}

function defaultTextNow(s: Record<string, string>, l: EditableLocale, key: DictKey): string {
  return s[textSettingKey(l, key)]?.trim() || defaultText(l, key);
}

/** Ask the admin to type a value; the next text message from them answers it. */
async function prompt(ctx: Context, p: Omit<Pending, "promptId"> & { text: string }) {
  if (!ctx.from) return;
  if (!dbAvailable()) {
    await ctx.reply(NO_DB);
    return;
  }
  cancelIntakePrompt(ctx.from.id);
  const msg = await ctx.reply(p.text, {
    reply_markup: new InlineKeyboard().text("✖ Отмена", "m:x"),
  });
  awaiting.set(ctx.from.id, {
    settingKey: p.settingKey,
    label: p.label,
    back: p.back,
    promptId: msg.message_id,
    at: Date.now(),
  });
}

// ---------- rendering helpers ----------

async function show(ctx: Context, screen: Screen, edit: boolean): Promise<void> {
  if (await showAdminIllustration(ctx, screen, edit)) return;
  const opts = { parse_mode: "HTML" as const, reply_markup: screen.kb };
  if (edit) {
    try {
      await ctx.editMessageText(screen.text, opts);
      return;
    } catch (e) {
      if (String(e).includes("message is not modified")) return;
      // e.g. the message is a photo card: fall through and send a new one
    }
  }
  try {
    await ctx.reply(screen.text, opts);
  } catch (e) {
    // A rejected Web App button (bad WEBAPP_URL) must not leave the admin with nothing.
    console.error("[menu] reply failed, retrying without Web App buttons:", e);
    recordBotError(e);
    const kb = new InlineKeyboard(
      screen.kb.inline_keyboard
        .map((row) => row.filter((b) => !("web_app" in b)))
        .filter((row) => row.length),
    );
    await ctx.reply(screen.text, { parse_mode: "HTML", reply_markup: kb });
  }
}

// Deleting profiles is the owner's; everything else needs the matching
// permission (owners hold them all).
const OWNER_ACTIONS = /^(pd|pdy)(:|$)/;
const ACTION_PERMS: [RegExp, StaffPerm][] = [
  [/^(st|se)(:|$)/, "settings"],
  [/^(tx|ts|tk|te|tr)(:|$)/, "texts"],
  [/^(pl|p[vfcstae]?)(:|$)/, "profiles"],
  [/^(ll|lla|l|ls)(:|$)/, "leads"],
];

const isOwnerView = (opts: MenuOptions, ctx: Context) =>
  opts.isOwner ? opts.isOwner(ctx.from?.id) : true;

/** Permissions behind the menu: all of them unless this is a manager. */
const menuPerms = (opts: MenuOptions, ctx: Context): readonly StaffPerm[] =>
  isOwnerView(opts, ctx) ? STAFF_PERMS : permsOf(ctx.from?.id);

export async function sendAdminMenu(ctx: Context, opts: MenuOptions): Promise<void> {
  await show(ctx, await homeScreen(opts, isOwnerView(opts, ctx), menuPerms(opts, ctx)), false);
}

// ---------- wiring ----------

/**
 * A former manager still has the «Админ-меню» button under the message field.
 * Registered before model chats and the concierge relay, so its text is
 * answered here and never forwarded to a model or the managers.
 */
export function registerStaleAdminButton(bot: Bot, isAdmin: (id?: number) => boolean): void {
  bot.hears(MENU_BUTTON, async (ctx, next) => {
    if (isAdmin(ctx.from?.id)) return next();
    const lang = guestLocale(ctx.from?.language_code);
    await ctx.reply(ADMIN_BUTTON_GONE[lang], { reply_markup: guestMenuReplyKeyboard(lang) });
  });
}

export function registerAdminMenu(bot: Bot, opts: MenuOptions): void {
  const guard = (ctx: Context) => opts.isAdmin(ctx.from?.id);

  bot.command("menu", async (ctx, next) => {
    if (!guard(ctx)) return next();
    await sendAdminMenu(ctx, opts);
  });
  bot.hears(MENU_BUTTON, async (ctx, next) => {
    if (!guard(ctx)) return next();
    await sendAdminMenu(ctx, opts);
  });

  // /cancel also clears a pending settings prompt (intake handles its own).
  bot.command("cancel", async (ctx, next) => {
    if (guard(ctx) && ctx.from && awaiting.delete(ctx.from.id)) {
      await ctx.reply("Ок, ввод отменён.");
      return;
    }
    return next();
  });

  // A typed value for a setting the admin chose to edit.
  bot.on("message:text", async (ctx, next) => {
    const from = ctx.from?.id;
    if (!from || !guard(ctx) || ctx.message.text.startsWith("/")) return next();
    const pending = awaiting.get(from);
    if (!pending || ctx.message.forward_origin) return next();
    awaiting.delete(from);
    if (Date.now() - (pending.at ?? 0) > PROMPT_TTL_MS) {
      // Abandoned long ago: this text is not the value (it may be a profile post).
      if (pending.promptId)
        await ctx.api.deleteMessage(ctx.chat.id, pending.promptId).catch(() => {});
      return next();
    }
    const raw = ctx.message.text.trim();
    let value = raw === "-" || raw === "—" ? "" : raw;
    if (pending.settingKey === TRUSTED_MANAGERS_KEY) {
      if (!isOwnerView(opts, ctx))
        return ctx.reply("Доверенные контакты может менять только владелец.");
      try {
        value = normalizeTrustedManagers(value);
      } catch (e) {
        awaiting.set(from, pending);
        return ctx.reply((e as Error).message);
      }
    }
    if (pending.settingKey === "audience_alert_channel" && value && !channelChatId(value)) {
      awaiting.set(from, pending);
      await ctx.reply("Укажите @username или ID канала -100…; «-» — отключить уведомления.");
      return;
    }
    if (pending.settingKey === "ai_staff_post_times") {
      const error = autopostTimesError(value);
      if (error) {
        awaiting.set(from, pending);
        await ctx.reply(error);
        return;
      }
    }
    try {
      await setSetting(pending.settingKey, value);
      if (pending.settingKey === PAY_DETAILS_KEY && !value) {
        await setSetting(PAY_QR_KEY, "");
        await setSetting(PAY_QR_TEXT_KEY, "");
      }
    } catch (e) {
      console.error("[menu] setSetting failed:", e);
      recordBotError(e);
      await ctx.reply("❌ Не удалось сохранить. Проверьте базу данных (📊 Состояние бота).");
      return;
    }
    if (pending.promptId)
      await ctx.api.deleteMessage(ctx.chat.id, pending.promptId).catch(() => {});
    await ctx.reply(
      value
        ? `✅ ${pending.label}: ${esc(short(value, 1000))}`
        : `✅ ${pending.label}: вернул исходное`,
      { parse_mode: "HTML" },
    );
    const screen =
      pending.back.kind === "settings"
        ? await settingsScreen(pending.back.group)
        : await textKeyScreen(pending.back.key);
    await show(ctx, screen, false);
  });

  // The cashier's details may be a payment QR code: a photo (with the details
  // in its caption) while «Касса: реквизиты» is being edited. Without this the
  // photo went to the profile intake as a new profile.
  bot.on("message:photo", async (ctx, next) => {
    const from = ctx.from?.id;
    const pending = from ? awaiting.get(from) : undefined;
    if (!from || !guard(ctx) || pending?.settingKey !== PAY_DETAILS_KEY) return next();
    if (Date.now() - (pending.at ?? 0) > PROMPT_TTL_MS) return next();
    awaiting.delete(from);
    const fileId = ctx.message.photo.at(-1)!.file_id;
    const caption = (ctx.message.caption ?? "").trim();
    // Read the code itself, so the guest gets a link/code to copy as well.
    let qrText = "";
    try {
      const file = await ctx.api.getFile(fileId);
      const token = process.env.BOT_TOKEN?.trim();
      if (file.file_path && token) {
        const res = await fetch(`https://api.telegram.org/file/bot${token}/${file.file_path}`, {
          signal: AbortSignal.timeout(20_000),
        });
        if (res.ok) {
          const { decodeQr } = await import("@/server/ai-staff/qr");
          qrText = (await decodeQr(Buffer.from(await res.arrayBuffer()))) ?? "";
        }
      }
    } catch (e) {
      console.warn("[menu] QR read failed:", e instanceof Error ? e.message : e);
    }
    try {
      await setSetting(PAY_QR_KEY, fileId);
      await setSetting(PAY_QR_TEXT_KEY, qrText);
      if (caption) await setSetting(PAY_DETAILS_KEY, caption);
    } catch (e) {
      recordBotError(e);
      await ctx.reply("❌ Не удалось сохранить. Проверьте базу данных (📊 Состояние бота).");
      return;
    }
    if (pending.promptId)
      await ctx.api.deleteMessage(ctx.chat.id, pending.promptId).catch(() => {});
    await ctx.reply(
      "✅ QR-код для оплаты сохранён — касса отправит его гостю вместе с суммой" +
        (caption
          ? " и условиями из подписи."
          : ". Условия оплаты можно добавить текстом в ту же настройку (QR при этом останется).") +
        (qrText
          ? `\n\nСодержимое QR прочитано — гость сможет скопировать его кнопкой:\n<code>${esc(short(qrText, 300))}</code>`
          : "\n\n⚠️ Содержимое QR прочитать не удалось: гостю уйдёт только картинка. Пришлите QR чётче (скриншот, без бликов)."),
      { parse_mode: "HTML" },
    );
    await show(
      ctx,
      await settingsScreen(pending.back.kind === "settings" ? pending.back.group : "a"),
      false,
    );
  });

  bot.callbackQuery(/^m:(.+)$/, async (ctx) => {
    if (!guard(ctx)) {
      await ctx.answerCallbackQuery({ text: "Недостаточно прав." });
      return;
    }
    const action = (ctx.match as RegExpMatchArray)[1];
    if (OWNER_ACTIONS.test(action) && !isOwnerView(opts, ctx)) {
      await ctx.answerCallbackQuery({ text: "Это может только владелец.", show_alert: true });
      return;
    }
    const need = ACTION_PERMS.find(([re]) => re.test(action))?.[1];
    if (need && !menuPerms(opts, ctx).includes(need)) {
      await ctx.answerCallbackQuery({
        text: "Владелец не выдал вам права на этот раздел.",
        show_alert: true,
      });
      return;
    }
    let m: RegExpMatchArray | null;
    try {
      if (action === "home") {
        await ctx.answerCallbackQuery();
        return show(
          ctx,
          await homeScreen(opts, isOwnerView(opts, ctx), menuPerms(opts, ctx)),
          true,
        );
      }
      if (action === "more") {
        await ctx.answerCallbackQuery();
        if (!isOwnerView(opts, ctx))
          return show(ctx, await homeScreen(opts, false, menuPerms(opts, ctx)), true);
        return show(ctx, ownerSettingsScreen(opts.webAppUrl), true);
      }
      if ((m = action.match(/^pl:(\d+)$/))) {
        await ctx.answerCallbackQuery();
        return show(ctx, await profileListScreen(Number(m[1])), true);
      }
      if ((m = action.match(new RegExp(`^p:(${UUID})$`)))) {
        await ctx.answerCallbackQuery();
        return show(ctx, await profileScreen(m[1], opts), true);
      }
      if ((m = action.match(new RegExp(`^p([vfc]):(${UUID})$`)))) {
        const p = dbAvailable() ? await getProfileById(m[2]) : null;
        if (!p) return ctx.answerCallbackQuery({ text: "Анкета не найдена.", show_alert: true });
        if (m[1] === "v") {
          const status = p.status === "published" ? "draft" : "published";
          const blocked = status === "published" ? await publishBlocker(p.id) : null;
          if (blocked) return ctx.answerCallbackQuery({ text: blocked, show_alert: true });
          await updateProfile(p.id, { status });
          if (status === "published") void announceProfile(p.id);
          await ctx.answerCallbackQuery({
            text: status === "published" ? "Показана на сайте" : "Скрыта",
          });
        } else if (m[1] === "c") {
          await updateProfile(p.id, { private: !p.private });
          // Back in the open catalogue: announce it like a new publication.
          if (p.private && p.status === "published") void announceProfile(p.id);
          // Into the closed catalogue: its post must leave the public channel.
          const retracted = p.private || (await retractAnnouncement(p.id));
          await ctx.answerCallbackQuery({
            text: p.private
              ? "🔓 Анкета снова в открытом каталоге"
              : "🔒 Анкета в закрытом каталоге: видна только после оплаты доступа" +
                (retracted ? "" : ". ⚠️ Пост в канале удалить не удалось — удалите его вручную."),
            show_alert: !retracted,
          });
        } else {
          await updateProfile(p.id, { featured: !p.featured });
          await ctx.answerCallbackQuery({
            text: p.featured ? "Убрана из избранного" : "⭐ В избранном",
          });
        }
        return show(ctx, await profileScreen(p.id, opts), true);
      }
      if ((m = action.match(new RegExp(`^ps:(available|limited|unavailable):(${UUID})$`)))) {
        const p = dbAvailable() ? await getProfileById(m[2]) : null;
        if (!p) return ctx.answerCallbackQuery({ text: "Анкета не найдена.", show_alert: true });
        const a = m[1] as DBProfile["availability"];
        if (p.availability !== a) await updateProfile(p.id, { availability: a });
        await ctx.answerCallbackQuery({ text: `Статус: ${AVAILABILITY_RU[a]}` });
        return show(ctx, await profileScreen(p.id, opts), true);
      }
      if ((m = action.match(new RegExp(`^pt:(0|7|30|r):(${UUID})$`)))) {
        const p = dbAvailable() ? await getProfileById(m[2]) : null;
        if (!p) return ctx.answerCallbackQuery({ text: "Анкета не найдена.", show_alert: true });
        if (m[1] === "r") {
          // Raise again: first in the list, keeping the remaining days.
          const left = p.top_until ? (new Date(p.top_until).getTime() - Date.now()) / 864e5 : 0;
          await setProfileTop(p.id, Math.max(left, 1));
          await ctx.answerCallbackQuery({ text: "⬆️ Теперь первая в каталоге" });
        } else {
          await setProfileTop(p.id, Number(m[1]));
          await ctx.answerCallbackQuery({
            text: m[1] === "0" ? "Убрана из топа" : `🔝 В топе на ${m[1]} дней`,
          });
        }
        return show(ctx, await profileScreen(p.id, opts), true);
      }
      if ((m = action.match(new RegExp(`^pa:(${UUID})$`)))) {
        const settings = await getSettings();
        if (!channelChatId(settings.info_channel)) {
          return ctx.answerCallbackQuery({
            text: "Сначала укажите инфо-канал: Настройки → Каналы.",
            show_alert: true,
          });
        }
        const ok = await announceProfile(m[1]);
        await ctx.answerCallbackQuery({
          text: ok
            ? "📣 Опубликована в канале"
            : "Не получилось. Проверьте, что бот — администратор канала с правом публикации.",
          show_alert: !ok,
        });
        return show(ctx, await profileScreen(m[1], opts), true);
      }
      if ((m = action.match(new RegExp(`^pe:(${UUID})$`)))) {
        const p = dbAvailable() ? await getProfileById(m[1]) : null;
        if (!p) return ctx.answerCallbackQuery({ text: "Анкета не найдена.", show_alert: true });
        await ctx.answerCallbackQuery();
        return startProfileEdit(ctx, p);
      }
      if ((m = action.match(new RegExp(`^pd:(${UUID})$`)))) {
        const p = dbAvailable() ? await getProfileById(m[1]) : null;
        if (!p) return ctx.answerCallbackQuery({ text: "Анкета не найдена.", show_alert: true });
        await ctx.answerCallbackQuery();
        return show(
          ctx,
          {
            text: `Удалить анкету <b>${esc(p.name)}</b>, ${p.age} вместе с фото?\nЭто нельзя отменить. Чтобы просто убрать её с сайта, нажмите «Скрыть».`,
            kb: new InlineKeyboard()
              .text("🗑 Да, удалить", `m:pdy:${p.id}`)
              .text("Нет", `m:p:${p.id}`),
          },
          true,
        );
      }
      if ((m = action.match(new RegExp(`^pdy:(${UUID})$`)))) {
        if (!dbAvailable()) return ctx.answerCallbackQuery({ text: NO_DB, show_alert: true });
        const retracted = await retractOrAlert(m[1], "deleted");
        await deletePhotoFiles(await deleteProfile(m[1]));
        await ctx.answerCallbackQuery({
          text: retracted
            ? "🗑 Удалено"
            : "🗑 Удалено. ⚠️ Пост в канале удалить не удалось — удалите его вручную (ссылка в сообщении).",
          show_alert: !retracted,
        });
        return show(ctx, await profileListScreen(0), true);
      }
      if (action === "ll" || action === "lla") {
        await ctx.answerCallbackQuery();
        return show(ctx, await leadListScreen(action === "lla"), true);
      }
      if ((m = action.match(new RegExp(`^l:(${UUID})$`)))) {
        await ctx.answerCallbackQuery();
        return show(ctx, await leadScreen(m[1]), true);
      }
      if ((m = action.match(new RegExp(`^ls:(new|in_progress|closed|lost):(${UUID})$`)))) {
        if (!dbAvailable()) return ctx.answerCallbackQuery({ text: NO_DB, show_alert: true });
        await changeLeadStatus(
          m[2],
          (m[1] === "lost" ? "closed" : m[1]) as LeadStatus,
          ctx.from?.username ? `@${ctx.from.username}` : ctx.from?.first_name,
          m[1] === "lost" ? "lost" : "done",
        );
        await ctx.answerCallbackQuery({ text: `Статус: ${LEAD_STATUS_LABEL[m[1]]}` });
        return show(ctx, await leadScreen(m[2]), true);
      }
      if ((m = action.match(/^st(?::([cbolpa]))?$/))) {
        await ctx.answerCallbackQuery();
        return show(ctx, await settingsScreen((m[1] as SettingGroup) ?? "c"), true);
      }
      if ((m = action.match(/^se:(\w+)$/)) && SETTING_KEYS[m[1]]) {
        const key = m[1];
        if (key === TRUSTED_MANAGERS_KEY && !isOwnerView(opts, ctx))
          return ctx.answerCallbackQuery({
            text: "Доверенные контакты может менять только владелец.",
            show_alert: true,
          });
        const def = SETTING_KEYS[key];
        await ctx.answerCallbackQuery();
        return prompt(ctx, {
          settingKey: key,
          label: def.label,
          back: { kind: "settings", group: def.group },
          text: `Отправьте новое значение для «${def.label}»: ${def.hint}.\nОтправьте «-», чтобы очистить.`,
        });
      }
      if (action === "tx") {
        await ctx.answerCallbackQuery();
        return show(ctx, textSectionsScreen(), true);
      }
      if ((m = action.match(/^ts:(\w+):(\d+)$/))) {
        await ctx.answerCallbackQuery();
        return show(ctx, await textListScreen(m[1], Number(m[2])), true);
      }
      if ((m = action.match(/^tk:([\w.]+)$/)) && isDictKey(m[1])) {
        await ctx.answerCallbackQuery();
        return show(ctx, await textKeyScreen(m[1]), true);
      }
      if ((m = action.match(/^te:(ru|en):([\w.]+)$/)) && isDictKey(m[2])) {
        const [l, key] = [m[1] as EditableLocale, m[2] as DictKey];
        await ctx.answerCallbackQuery();
        return prompt(ctx, {
          settingKey: textSettingKey(l, key),
          label: l === "ru" ? "Текст (RU)" : "Текст (EN)",
          back: { kind: "text", key },
          text: `Сейчас:\n${defaultTextNow(await getSettings(), l, key)}\n\nОтправьте новый текст${l === "en" ? " на английском" : ""}. «-» — вернуть исходный.`,
        });
      }
      if ((m = action.match(/^tr:([\w.]+)$/)) && isDictKey(m[1])) {
        if (!dbAvailable()) return ctx.answerCallbackQuery({ text: NO_DB, show_alert: true });
        const key = m[1];
        for (const l of EDITABLE_LOCALES) await setSetting(textSettingKey(l, key), "");
        await ctx.answerCallbackQuery({ text: "Вернул исходный текст" });
        return show(ctx, await textKeyScreen(key), true);
      }
      if (action === "x") {
        awaiting.delete(ctx.from.id);
        await ctx.answerCallbackQuery({ text: "Ввод отменён" });
        await ctx.deleteMessage().catch(() => {});
        return;
      }
      if (action === "status") {
        await ctx.answerCallbackQuery();
        return show(
          ctx,
          {
            text: await opts.statusText(),
            kb: new InlineKeyboard().text("↻ Обновить", "m:status").text("« Меню", "m:home"),
          },
          true,
        );
      }
      if (action === "howto") {
        await ctx.answerCallbackQuery();
        return show(ctx, howtoScreen(), true);
      }
      await ctx.answerCallbackQuery();
    } catch (e) {
      console.error("[menu] action failed:", action, e);
      recordBotError(e);
      await ctx
        .answerCallbackQuery({ text: "Ошибка — подробности в «Состояние бота».", show_alert: true })
        .catch(() => {});
    }
  });
}
