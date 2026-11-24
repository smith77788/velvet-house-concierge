import crypto from "node:crypto";
import path from "node:path";
import { InlineKeyboard, type Bot, type Context } from "grammy";
import type { Message } from "grammy/types";
import { parseProfileCaption, resolveCities, splitList, toLanguages } from "./parser";
import {
  AVAILABILITY_RU,
  normalizeProfile,
  type Normalized,
  type ProfileFields,
} from "@/lib/profile-format";
import { CITIES, languageLabel, type Availability } from "@/lib/cities";
import {
  dbAvailable,
  getSettings,
  insertProfileResult,
  updateProfile,
  addPhoto,
  deletePhotosOf,
  findProfileByImportKey,
  type DBProfile,
} from "@/server/db";
import { savePhoto, deletePhotoFiles } from "@/server/uploads";
import { recordBotError } from "./status";
import { deleteIntakeDraft, loadIntakeDraft, saveIntakeDraft } from "@/server/intake-drafts";
import { updateImportJob, upsertImportJob } from "@/server/import-queue";
import { escapeHtml as esc } from "@/server/inquiry";
import { announceProfile, retractAnnouncement } from "@/server/channel";
import { downloadTelegramFile } from "@/server/telegram-file";
import {
  addCustomProfileService,
  deleteProfileServiceCatalogEntry,
  listEffectiveProfileServices,
  listProfileServiceCatalog,
  reorderProfileServiceCatalog,
  toggleProfileService,
  updateProfileServiceCatalogEntry,
} from "@/server/profile-services";
import {
  channelSourceKey,
  channelSourceLabel,
  channelSourceProvenance,
  type ChannelSourceProvenance,
} from "@/server/channel-provenance";

// Profile intake: an admin forwards a post from the channel (text, a photo, or
// a whole album) → the bot parses it into the canonical profile format, shows
// a preview card with buttons, lets the admin fix any field, and only then
// publishes to the catalogue (site + Mini App). Re-forwarding the same channel
// post updates the existing profile instead of creating a duplicate.

type MediaItem = { fileId: string; ext: string };

type EditableField =
  "name" | "age" | "height" | "languages" | "interests" | "intro" | "bio" | "city";

type Draft = {
  id: string;
  chatId: number;
  fields: ProfileFields;
  /** Short intro typed by the admin; otherwise it is derived from the bio. */
  introManual: boolean;
  cityRaw: string;
  check: Normalized;
  media: MediaItem[];
  skippedMedia: number;
  audit: IntakeAudit;
  source: ChannelSourceProvenance | null;
  /** The profile this draft overwrites; `hidden` when it is not on the site now. */
  existing: { id: string; name: string; hidden?: boolean } | null;
  /** Goes to the closed (paid) catalogue, never the public one. */
  private: boolean;
  /** Telegram operator who reviewed and confirmed this draft. */
  operatorId: number;
  /** Original caption/text retained for the source audit record. */
  sourceText: string;
  sourceReceivedAt: string | null;
  preview: { messageId: number; withPhoto: boolean } | null;
  busy: boolean;
  /** Set immediately after INSERT so a retry updates instead of duplicating. */
  persistedId?: string;
  /** Publication requires an explicit second tap after the operator reviews the preview. */
  publishArmed: boolean;
  /** Opened from the admin menu to edit a catalogue profile (not a forward). */
  fromCatalog: boolean;
  /** A city chosen in the editor replaces the catalogue location list on save. */
  cityChanged: boolean;
  createdAt: number;
};

type IntakeAudit = {
  recognized: string[];
  missing: string[];
  suspicious: string[];
  sanitized: string[];
};

export type IntakeOptions = {
  isAdmin: (id?: number) => boolean;
  webAppUrl: string;
  /** Called when the bot starts waiting for a typed value from this admin. */
  onPrompt?: (adminId: number) => void;
};

const DRAFT_TTL_MS = 24 * 60 * 60 * 1000;
const GROUP_WAIT_MS = 900;
const CAPTION_LIMIT = 1024;
const IMAGE_EXTS = new Set([".jpg", ".jpeg", ".png", ".webp"]);

const drafts = new Map<string, Draft>();
/** Admin id → field they are about to type a new value for. */
const awaiting = new Map<
  number,
  {
    draftId: string;
    field: EditableField | "service" | "service-rename";
    at: number;
    /** The service being renamed (for field "service-rename"). */
    slug?: string;
  }
>();
/** An edit prompt left unanswered this long no longer captures the admin's text. */
const PROMPT_TTL_MS = 15 * 60 * 1000;
const groups = new Map<
  string,
  { messages: Message[]; ctx: Context; timer: ReturnType<typeof setTimeout> }
>();

const FIELD_LABEL: Record<EditableField, string> = {
  name: "Имя",
  age: "Возраст",
  city: "Город",
  height: "Рост",
  languages: "Языки",
  interests: "Интересы",
  intro: "Кратко",
  bio: "Описание",
};

const FIELD_HINT: Partial<Record<EditableField, string>> = {
  height: "число в сантиметрах, «-» чтобы убрать",
  languages: "через запятую: русский, английский",
  interests: "через запятую, до 5 штук",
  intro: "одна фраза до 140 символов, «-» чтобы собрать из описания",
  city: CITIES.map((c) => c.ru).join(", "),
};

const FIELD_NAMES: Array<[keyof ProfileFields, string]> = [
  ["name", "имя"],
  ["age", "возраст"],
  ["citySlug", "город"],
  ["heightCm", "рост"],
  ["weightKg", "вес"],
  ["bust", "грудь"],
  ["measurements", "параметры"],
  ["details", "доп. данные"],
  ["languages", "языки"],
  ["interests", "интересы"],
  ["shortIntro", "кратко"],
  ["bio", "описание"],
];

function auditInput(text: string, fields: ProfileFields, check: Normalized): IntakeAudit {
  const recognized = recognizedFields(fields);
  const missing = check.errors
    .filter((error) => /нет имени|нет возраста|город не распознан/.test(error))
    .map((error) => error.replace(/ —.*$/, ""));
  const sanitized = new Set<string>();
  // Keep the audit conservative but do not miss short handles in forwarded
  // posts. The catalogue never stores this content, so even a one-character
  // handle is useful to surface to the admin before publication.
  if (
    /(?:https?:\/\/|t\.me\/|@[\p{L}\d_]{1,}|\b(?:связь|контакт|whatsapp|telegram)\b)/iu.test(text)
  )
    sanitized.add("контакты/ссылки");
  if (/(?:₽|руб\.?|\$|usd|aed|€|eur|дирх|\b(?:цена|прайс|стоимость|час|ночь)\b)/iu.test(text))
    sanitized.add("цены");
  return { recognized, missing, suspicious: check.warnings, sanitized: [...sanitized] };
}

function recognizedFields(fields: ProfileFields): string[] {
  return FIELD_NAMES.filter(([key]) => {
    const value = fields[key];
    return Array.isArray(value) ? value.length > 0 : value !== "" && value !== null && value !== 0;
  }).map(([, label]) => label);
}

/** Defense in depth for parser output: imported contact text must not reach the preview or DB. */
function scrubImportedText(value: string): string {
  return value
    .replace(/https?:\/\/\S+|t\.me\/\S+/giu, " ")
    .replace(/(^|\s)@[\p{L}\d_]{1,}/gu, "$1")
    .replace(/(?:^|\s)(?:связь|контакт|whatsapp|telegram)\s*[:—-]?.*$/imu, "")
    .replace(/[ \t]{2,}/g, " ")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function scrubImportedFields(fields: ProfileFields): ProfileFields {
  return {
    ...fields,
    shortIntro: scrubImportedText(fields.shortIntro),
    bio: scrubImportedText(fields.bio),
    interests: fields.interests.map(scrubImportedText).filter(Boolean),
    details: (fields.details ?? [])
      .map((detail) => ({
        label: scrubImportedText(detail.label),
        value: scrubImportedText(detail.value),
      }))
      .filter((detail) => detail.label && detail.value),
  };
}

// ---------- rendering ----------

/** The canonical profile card, identical for every profile. */
const CARD_LABELS = {
  ru: {
    noName: "Без имени",
    city: "город?",
    height: "Рост",
    cm: "см",
    weight: "Вес",
    kg: "кг",
    bust: "Грудь",
    measurements: "Параметры",
    languages: "Языки",
    interests: "Интересы",
    status: "Статус",
    travel: "Поездки",
    yes: "да",
    no: "нет",
    featured: "⭐ В избранном",
    availability: AVAILABILITY_RU,
  },
  en: {
    noName: "No name",
    city: "city?",
    height: "Height",
    cm: "cm",
    weight: "Weight",
    kg: "kg",
    bust: "Bust",
    measurements: "Measurements",
    languages: "Languages",
    interests: "Interests",
    status: "Status",
    travel: "Travel",
    yes: "yes",
    no: "no",
    featured: "⭐ Featured",
    availability: { available: "available", limited: "by appointment", unavailable: "busy" },
  },
  ar: {
    noName: "بدون اسم",
    city: "المدينة؟",
    height: "الطول",
    cm: "سم",
    weight: "الوزن",
    kg: "كغ",
    bust: "الصدر",
    measurements: "المقاسات",
    languages: "اللغات",
    interests: "الاهتمامات",
    status: "الحالة",
    travel: "السفر",
    yes: "نعم",
    no: "لا",
    featured: "⭐ مميزة",
    availability: { available: "متاحة", limited: "بموعد مسبق", unavailable: "مشغولة" },
  },
} as const;

export function renderProfileCard(
  p: ProfileFields,
  bioLimit = Infinity,
  lang: "ru" | "en" | "ar" = "ru",
): string {
  const L = CARD_LABELS[lang];
  const cities = (p.citySlugs?.length ? p.citySlugs : [p.citySlug])
    .map((slug) => CITIES.find((c) => c.slug === slug)?.[lang] ?? slug)
    .filter(Boolean)
    .join(" · ");
  const bio =
    p.bio.length > bioLimit ? p.bio.slice(0, Math.max(0, bioLimit - 1)).trimEnd() + "…" : p.bio;
  return [
    `<b>${esc(p.name || L.noName)}</b>, ${p.age || "—"} · ${esc(cities || L.city)}`,
    p.shortIntro ? `<i>${esc(p.shortIntro)}</i>` : null,
    "",
    p.heightCm ? `${L.height}: ${p.heightCm} ${L.cm}` : null,
    p.weightKg ? `${L.weight}: ${p.weightKg} ${L.kg}` : null,
    p.bust ? `${L.bust}: ${esc(p.bust)}` : null,
    p.measurements ? `${L.measurements}: ${esc(p.measurements)}` : null,
    ...(p.details ?? []).map((detail) => `${esc(detail.label)}: ${esc(detail.value)}`),
    `${L.languages}: ${esc(p.languages.map((x) => languageLabel(x, lang)).join(", ") || "—")}`,
    p.interests.length ? `${L.interests}: ${esc(p.interests.join(", "))}` : null,
    `${L.status}: ${L.availability[p.availability]} · ${L.travel}: ${p.travelAvailable ? L.yes : L.no}`,
    p.featured ? L.featured : null,
    bio ? `\n${esc(bio)}` : null,
  ]
    .filter((x) => x !== null)
    .join("\n");
}

function previewText(d: Draft, limit: number): string {
  const { errors } = d.check;
  const head = [
    d.fromCatalog
      ? `✏️ <b>Редактирование анкеты</b> «${esc(d.existing?.name ?? "")}»`
      : d.existing
        ? `♻️ <b>Обновление анкеты</b> «${esc(d.existing.name)}» (этот пост уже импортирован)`
        : "📝 <b>Предпросмотр анкеты</b>",
    "",
  ];
  const media = [
    d.existing && d.media.length === 0 ? "Фото: без изменений" : `Фото: ${d.media.length}`,
  ];
  if (d.skippedMedia) media.push(`видео и файлы пропущены: ${d.skippedMedia}`);
  if (d.private) media.push("🔒 закрытый каталог");
  if (d.source) {
    media.push(channelSourceLabel(d.source));
  } else if (!d.fromCatalog) {
    media.push("Источник: сообщение не переслано из канала");
  }
  const audit = [
    d.audit.recognized.length ? `✅ Распознано: ${d.audit.recognized.join(", ")}` : null,
    d.audit.missing.length ? `⛔ Не хватает: ${d.audit.missing.join(", ")}` : null,
    d.audit.suspicious.length ? `⚠️ Подозрительно: ${d.audit.suspicious.join("; ")}` : null,
    d.audit.sanitized.length ? `🧹 Не попадёт в каталог: ${d.audit.sanitized.join(", ")}` : null,
  ].filter((line): line is string => !!line);
  const foot = ["", `<i>${media.join(" · ")}</i>`, ...audit];
  if (d.check.profile.citySlug === "" && d.cityRaw) foot.push(`Город в посте: «${esc(d.cityRaw)}»`);
  if (errors.length) foot.push(`⛔ Исправьте: ${esc(errors.join("; "))}`);
  // Normalisation warnings are included in the explicit suspicious-fields
  // audit line above so the operator sees one actionable report.

  const build = (bioLimit: number) =>
    [...head, renderProfileCard(d.check.profile, bioLimit), ...foot].join("\n");
  let text = build(Infinity);
  if (text.length <= limit) return text;
  // Trim the bio for the preview only (stored in full), leaving room for the rest.
  const over = text.length - limit + 20;
  text = build(Math.max(0, d.check.profile.bio.length - over));
  return text.slice(0, limit);
}

/** Label of the button that saves the draft as published. */
function publishLabel(d: Draft): string {
  if (!d.existing) return "✅ Опубликовать";
  // Saving a hidden profile also puts it on the site: say so on the button.
  if (d.existing.hidden)
    return d.fromCatalog ? "✅ Сохранить и показать" : "✅ Обновить и показать";
  return d.fromCatalog ? "✅ Сохранить" : "✅ Обновить";
}

function mainKeyboard(d: Draft): InlineKeyboard {
  const kb = new InlineKeyboard()
    .text(
      d.publishArmed ? "🚀 Подтвердить публикацию" : publishLabel(d),
      d.publishArmed ? `pf:${d.id}:confirm` : `pf:${d.id}:pub`,
    )
    .text("📝 В черновики", `pf:${d.id}:draft`)
    .row()
    .text("✏️ Изменить", `pf:${d.id}:edit`)
    .text("❌ Отмена", `pf:${d.id}:cancel`)
    .row()
    // Set before publishing, so a closed profile is never public even for a moment.
    .text(
      d.private ? "🔒 В закрытом каталоге ✓" : "🔒 Сразу в закрытый каталог",
      `pf:${d.id}:t:private`,
    );
  return kb;
}

function editKeyboard(d: Draft): InlineKeyboard {
  const f = d.fields;
  const b = (field: EditableField) => [FIELD_LABEL[field], `pf:${d.id}:f:${field}`] as const;
  return new InlineKeyboard()
    .text(...b("name"))
    .text(...b("age"))
    .text(...b("city"))
    .row()
    .text(...b("height"))
    .text(...b("languages"))
    .text(...b("interests"))
    .row()
    .text(...b("intro"))
    .text(...b("bio"))
    .row()
    .text(`Статус: ${AVAILABILITY_RU[f.availability]}`, `pf:${d.id}:status`)
    .text(`Поездки: ${f.travelAvailable ? "да" : "нет"}`, `pf:${d.id}:t:travel`)
    .row()
    .text(f.featured ? "⭐ Убрать из избранного" : "☆ В избранное", `pf:${d.id}:t:featured`)
    .row()
    .text("🧾 Услуги", `pf:${d.id}:svc`)
    .row()
    .text("« Готово", `pf:${d.id}:back`);
}

/** The saved profile this card edits; services live on it, not on the draft. */
function savedProfileId(d: Draft): string | null {
  return d.existing?.id ?? d.persistedId ?? null;
}

/**
 * The shared service list as switches for this profile. A tap saves at once;
 * the button index points into the list as sorted when the keyboard was drawn
 * (Telegram callback data is too short for long service ids).
 */
function clip(label: string, max = 60): string {
  return label.length > max ? `${label.slice(0, max - 1)}…` : label;
}

async function servicesKeyboard(d: Draft, profileId: string): Promise<InlineKeyboard> {
  const [catalog, effective] = await Promise.all([
    listProfileServiceCatalog(),
    listEffectiveProfileServices([profileId]),
  ]);
  const titles = new Map((effective.get(profileId) ?? []).map((s) => [s.slug, s.title.ru]));
  const on = new Set((effective.get(profileId) ?? []).map((service) => service.slug));
  const kb = new InlineKeyboard();
  catalog.forEach((service, i) => {
    const name = titles.get(service.slug) ?? service.title.ru;
    kb.text(clip(`${on.has(service.slug) ? "✅" : "▫️"} ${name}`), `pf:${d.id}:sv:${i}`).row();
  });
  return kb
    .text("➕ Своя услуга", `pf:${d.id}:svadd`)
    .text("⚙️ Изменить список", `pf:${d.id}:svmg`)
    .row()
    .text("« Назад", `pf:${d.id}:edit`);
}

/** The shared list in management mode: tap a service to rename/delete/move it. */
async function servicesManageKeyboard(d: Draft): Promise<InlineKeyboard> {
  const catalog = await listProfileServiceCatalog();
  const kb = new InlineKeyboard();
  catalog.forEach((service, i) => {
    const mark = service.includedWithTime ? "🕒" : "➕";
    const shown = service.enabled ? "" : " (выкл)";
    kb.text(clip(`${mark} ${service.title.ru}${shown}`), `pf:${d.id}:svm:${i}`).row();
  });
  return kb.text("« К услугам", `pf:${d.id}:svc`);
}

/** The actions for one shared service. `i` is its index in the sorted list. */
async function serviceActionKeyboard(d: Draft, i: number): Promise<InlineKeyboard | null> {
  const catalog = await listProfileServiceCatalog();
  const service = catalog[i];
  if (!service) return null;
  const kb = new InlineKeyboard()
    .text("✏️ Переименовать", `pf:${d.id}:svren:${i}`)
    .row()
    .text(
      service.includedWithTime ? "🕒 Входит → сделать отдельной" : "➕ Отдельно → во встречу",
      `pf:${d.id}:svfmt:${i}`,
    )
    .row()
    .text(
      service.enabled ? "Выключить у всех по умолчанию" : "Включить у всех по умолчанию",
      `pf:${d.id}:sven:${i}`,
    )
    .row();
  if (i > 0) kb.text("⬆️ Выше", `pf:${d.id}:svup:${i}`);
  if (i < catalog.length - 1) kb.text("⬇️ Ниже", `pf:${d.id}:svdn:${i}`);
  return kb
    .row()
    .text("🗑 Удалить у всех", `pf:${d.id}:svdel:${i}`)
    .row()
    .text("« Назад", `pf:${d.id}:svmg`);
}

function cityKeyboard(d: Draft): InlineKeyboard {
  const kb = new InlineKeyboard();
  CITIES.forEach((c, i) => {
    kb.text(c.ru, `pf:${d.id}:c:${c.slug}`);
    if (i % 2 === 1) kb.row();
  });
  return kb.row().text("« Назад", `pf:${d.id}:edit`);
}

function statusKeyboard(d: Draft): InlineKeyboard {
  const kb = new InlineKeyboard();
  (Object.keys(AVAILABILITY_RU) as Availability[]).forEach((a) =>
    kb.text(AVAILABILITY_RU[a], `pf:${d.id}:a:${a}`),
  );
  return kb.row().text("« Назад", `pf:${d.id}:edit`);
}

function recheck(d: Draft) {
  d.check = normalizeProfile({ ...d.fields, shortIntro: d.introManual ? d.fields.shortIntro : "" });
  // Keep stored fields canonical so repeated edits stay stable.
  d.fields = { ...d.check.profile, shortIntro: d.introManual ? d.check.profile.shortIntro : "" };
  d.audit.recognized = recognizedFields(d.fields);
  d.audit.missing = d.check.errors
    .filter((error) => /нет имени|нет возраста|город не распознан/.test(error))
    .map((error) => error.replace(/ —.*$/, ""));
  d.audit.suspicious = d.check.warnings;
}

async function sendPreview(
  ctx: Context,
  d: Draft,
  kb: InlineKeyboard = mainKeyboard(d),
): Promise<void> {
  const cover = d.media[0];
  if (cover) {
    try {
      const m = await ctx.api.sendPhoto(d.chatId, cover.fileId, {
        caption: previewText(d, CAPTION_LIMIT),
        parse_mode: "HTML",
        reply_markup: kb,
      });
      d.preview = { messageId: m.message_id, withPhoto: true };
      return;
    } catch (e) {
      // e.g. an image sent as a file: fall back to a text preview
      console.error("[intake] photo preview failed:", e);
    }
  }
  const m = await ctx.api.sendMessage(d.chatId, previewText(d, 4096), {
    parse_mode: "HTML",
    reply_markup: kb,
  });
  d.preview = { messageId: m.message_id, withPhoto: false };
}

/** Re-render the preview in place with the given keyboard. */
async function refreshPreview(ctx: Context, d: Draft, kb: InlineKeyboard): Promise<void> {
  if (!d.preview) return;
  const { messageId, withPhoto } = d.preview;
  try {
    if (withPhoto) {
      await ctx.api.editMessageCaption(d.chatId, messageId, {
        caption: previewText(d, CAPTION_LIMIT),
        parse_mode: "HTML",
        reply_markup: kb,
      });
    } else {
      await ctx.api.editMessageText(d.chatId, messageId, previewText(d, 4096), {
        parse_mode: "HTML",
        reply_markup: kb,
      });
    }
  } catch (e) {
    if (!String(e).includes("message is not modified")) throw e;
  }
}

/** Replace the final state of the preview: plain text, no buttons. */
async function closePreview(ctx: Context, d: Draft, text: string, kb?: InlineKeyboard) {
  if (!d.preview) return;
  const { messageId, withPhoto } = d.preview;
  const markup = kb ?? new InlineKeyboard();
  try {
    if (withPhoto)
      await ctx.api.editMessageCaption(d.chatId, messageId, {
        caption: text,
        parse_mode: "HTML",
        reply_markup: markup,
      });
    else
      await ctx.api.editMessageText(d.chatId, messageId, text, {
        parse_mode: "HTML",
        reply_markup: markup,
      });
  } catch (e) {
    if (kb) return closePreview(ctx, d, text); // a rejected Web App button must not hide the result
    console.error("[intake] closePreview failed:", e);
  }
}

// ---------- intake ----------

function mediaOf(msg: Message): MediaItem | "skip" | null {
  if (msg.photo?.length) return { fileId: msg.photo[msg.photo.length - 1].file_id, ext: ".jpg" };
  const doc = msg.document;
  if (doc) {
    const ext =
      path.extname(doc.file_name ?? "").toLowerCase() ||
      (doc.mime_type === "image/png" ? ".png" : ".jpg");
    if (doc.mime_type?.startsWith("image/") && IMAGE_EXTS.has(ext))
      return { fileId: doc.file_id, ext };
    return "skip";
  }
  if (msg.video || msg.animation || msg.video_note || msg.audio || msg.voice) return "skip";
  return null;
}

/** Keep a draft in memory and mirror it to the DB so its card survives a restart. */
function remember(d: Draft): void {
  drafts.set(d.id, d);
  saveIntakeDraft(d.id, { ...d, busy: false }).catch((e) => {
    console.error("[intake] draft persist failed:", e);
  });
  if (!d.fromCatalog) {
    upsertImportJob(importJobInput(d)).catch((e) => {
      console.error("[intake] import queue refresh failed:", e);
    });
  }
}

function importJobInput(d: Draft, status: "preview" | "draft" = "preview") {
  return {
    id: d.id,
    status,
    operatorId: d.operatorId,
    profileId: d.existing?.id ?? d.persistedId ?? null,
    sourceKey: d.source ? channelSourceKey(d.source) : null,
    sourceLabel: d.source ? channelSourceLabel(d.source) : null,
    name: d.check.profile.name,
    citySlug: d.check.profile.citySlug,
    recognized: d.audit.recognized,
    missing: d.audit.missing,
    warnings: d.audit.suspicious,
    skippedMedia: d.skippedMedia,
  } as const;
}

function forget(id: string): void {
  drafts.delete(id);
  deleteIntakeDraft(id).catch((e) => console.error("[intake] draft delete failed:", e));
}

/** A draft from memory, or — after a deploy/restart — from the DB. */
async function findDraft(id: string): Promise<Draft | null> {
  const mem = drafts.get(id);
  if (mem) return mem;
  try {
    const stored = await loadIntakeDraft<Draft>(id);
    if (!stored) return null;
    const d: Draft = { ...stored, busy: false };
    drafts.set(d.id, d);
    return d;
  } catch (e) {
    console.error("[intake] draft load failed:", e);
    return null;
  }
}

function sweepDrafts() {
  const now = Date.now();
  for (const [id, d] of drafts) if (now - d.createdAt > DRAFT_TTL_MS) drafts.delete(id);
}

async function handlePost(ctx: Context, messages: Message[]): Promise<void> {
  const chatId = ctx.chat?.id;
  if (!chatId) return;
  messages.sort((a, b) => a.message_id - b.message_id);
  const text = messages.map((m) => m.caption ?? m.text ?? "").find((t) => t.trim()) ?? "";
  const media: MediaItem[] = [];
  let skippedMedia = 0;
  for (const m of messages) {
    const item = mediaOf(m);
    if (item === "skip") skippedMedia++;
    else if (item) media.push(item);
  }
  if (!text.trim() && media.length === 0) {
    if (skippedMedia) await ctx.reply("В посте только видео/файлы — нужны фото или текст анкеты.");
    return;
  }

  const source = channelSourceProvenance(messages);
  let existing: Draft["existing"] = null;
  let closed = false;
  if (dbAvailable()) {
    try {
      // Optional: accept posts only when forwarded from the configured channel.
      // These reads are independent; keeping them parallel removes one full
      // database round-trip from the admin's preview path.
      const [settings, found] = await Promise.all([
        getSettings(),
        source ? findProfileByImportKey(channelSourceKey(source)) : Promise.resolve(null),
      ]);
      const src = (settings.source_channel || "").trim().replace(/^@/, "").toLowerCase();
      if (src && source) {
        const chat = source;
        const candidates = [
          chat.username?.toLowerCase(),
          String(chat.chatId),
          chat.title?.toLowerCase(),
        ];
        if (!candidates.includes(src)) {
          await ctx.reply(
            `Принимаю анкеты только пересылкой из канала @${esc(src)}. Перешлите пост оттуда.`,
            {
              parse_mode: "HTML",
            },
          );
          return;
        }
      } else if (src) {
        await ctx.reply(
          `Принимаю анкеты только пересылкой из канала @${esc(src)}. Перешлите пост оттуда.`,
          { parse_mode: "HTML" },
        );
        return;
      }
      if (found) {
        existing = { id: found.id, name: found.name, hidden: found.status !== "published" };
        closed = found.private;
      }
    } catch (e) {
      console.error("[intake] settings/duplicate lookup failed:", e);
      recordBotError(e);
    }
  }

  sweepDrafts();
  const parsed = parseProfileCaption(text);
  const { cityRaw, ...parsedFields } = parsed;
  const fields = scrubImportedFields(parsedFields);
  const initialCheck = normalizeProfile(fields);
  const d: Draft = {
    id: crypto.randomBytes(4).toString("hex"),
    chatId,
    fields,
    introManual: !!fields.shortIntro.trim(),
    cityRaw,
    check: initialCheck,
    media: media.slice(0, 10),
    skippedMedia,
    audit: auditInput(text, fields, initialCheck),
    source,
    existing,
    private: closed,
    operatorId: ctx.from?.id ?? chatId,
    sourceText: text,
    sourceReceivedAt:
      typeof messages[0]?.date === "number"
        ? new Date(messages[0].date * 1000).toISOString()
        : null,
    publishArmed: false,
    preview: null,
    busy: false,
    fromCatalog: false,
    cityChanged: false,
    createdAt: Date.now(),
  };
  recheck(d);

  // Keep a durable operator queue entry before sending the preview. The
  // in-memory/JSON draft still owns Telegram callback state; this record is
  // the restart-safe audit and dry-run boundary for the admin panel.
  try {
    await upsertImportJob(importJobInput(d));
  } catch (e) {
    console.error("[intake] import queue persist failed:", e);
    recordBotError(e);
  }

  drafts.set(d.id, d);
  await sendPreview(ctx, d);
  remember(d);
}

async function downloadFile(ctx: Context, fileId: string): Promise<Buffer | null> {
  const token = process.env.BOT_TOKEN;
  if (!token) return null;
  try {
    const file = await ctx.api.getFile(fileId);
    if (!file.file_path) return null;
    return await downloadTelegramFile(
      `https://api.telegram.org/file/bot${token}/${file.file_path}`,
    );
  } catch (e) {
    console.error("[intake] download failed:", e);
    return null;
  }
}

async function publish(ctx: Context, d: Draft, status: "published" | "draft", opts: IntakeOptions) {
  const p = d.check.profile;
  const imported = !d.fromCatalog;
  const carriesSource = imported && (!d.existing || !!d.source);
  const provenance = carriesSource
    ? {
        kind: d.source ? ("telegram" as const) : ("manual" as const),
        chatId: d.source?.chatId ?? null,
        messageId: d.source?.primaryMessageId ?? null,
        receivedAt: d.sourceReceivedAt ?? new Date().toISOString(),
        rawText: d.sourceText,
        metadata: {
          operatorId: d.operatorId,
          skippedMedia: d.skippedMedia,
          sourceKey: d.source ? channelSourceKey(d.source) : null,
          sourceMessageIds: d.source?.messageIds.join(",") ?? null,
          sourceAlbumId: d.source?.albumId ?? null,
          sourceTitle: d.source?.title ?? null,
          sourceUsername: d.source?.username ?? null,
        },
      }
    : undefined;
  const row = {
    name: p.name,
    age: p.age,
    city_slug: p.citySlug,
    languages: p.languages,
    interests: p.interests,
    short_intro: p.shortIntro,
    bio: p.bio,
    height_cm: p.heightCm,
    weight_kg: p.weightKg ?? null,
    bust: p.bust ?? "",
    measurements: p.measurements ?? "",
    details: p.details ?? [],
    availability: p.availability,
    travel_available: p.travelAvailable,
    featured: p.featured,
    private: d.private,
    status,
    ...(carriesSource
      ? {
          source_message_id: d.source?.primaryMessageId ?? null,
          source_chat_id: d.source?.chatId ?? null,
        }
      : {}),
    ...(provenance ? { provenance } : {}),
    ...(d.source ? { idempotencyKey: channelSourceKey(d.source) } : {}),
    auditActor: `telegram:${d.operatorId}`,
    ...(d.cityChanged
      ? { locations: [{ citySlug: p.citySlug, primary: true, order: 0 }] }
      : !d.fromCatalog && p.citySlugs?.length
        ? {
            locations: p.citySlugs.map((citySlug, order) => ({
              citySlug,
              primary: order === 0,
              order,
            })),
          }
        : {}),
  };

  // Download first, so a failed download never leaves a profile without photos.
  const files: string[] = [];
  for (const m of d.media) {
    const buf = await downloadFile(ctx, m.fileId);
    const name = buf && (await savePhoto(buf));
    if (name) files.push(name);
  }

  let wasExisting = !!d.existing || !!d.persistedId;
  let id: string;
  if (d.existing || d.persistedId) {
    id = d.existing?.id ?? d.persistedId!;
    await updateProfile(id, row);
    if (files.length) {
      const old = await deletePhotosOf(id);
      await deletePhotoFiles(old);
    }
  } else {
    const result = await insertProfileResult({
      ...row,
    });
    id = result.id;
    if (!result.created) {
      wasExisting = true;
      await updateProfile(id, row);
      if (files.length) {
        const old = await deletePhotosOf(id);
        await deletePhotoFiles(old);
      }
    }
    d.persistedId = id;
  }
  for (let i = 0; i < files.length; i++) await addPhoto(id, files[i], i);
  // Mark the durable job only after profile and all downloaded photos are
  // persisted. If a photo write fails, the outer handler can still record a
  // failed job instead of leaving a falsely published audit state.
  await updateImportJob(d.id, { status, profileId: id, error: null });
  // Announce a newly published profile in the info channel (once, best effort).
  if (status === "published") void announceProfile(id);
  // A closed-catalogue profile never keeps a post in the public channel
  // (no-op when there is none, e.g. a new profile).
  if (d.private) void retractAnnouncement(id);

  const verb = wasExisting
    ? "обновлена"
    : status === "published"
      ? "опубликована"
      : "сохранена в черновики";
  const lines = [
    `✅ Анкета ${verb}: <b>${esc(p.name)}</b>, ${p.age} · ${esc(CITIES.find((c) => c.slug === p.citySlug)?.ru ?? "")}`,
    d.existing && d.media.length === 0
      ? "Фото: без изменений"
      : `Фото: ${files.length}${files.length < d.media.length ? ` из ${d.media.length} (часть не скачалась)` : ""}`,
    status === "published"
      ? d.private
        ? "🔒 Видна только в закрытом каталоге."
        : "Видна на сайте и в приложении."
      : `Скрыта. Опубликовать: /show ${id.slice(0, 8)}`,
    `ID: <code>${id}</code>`,
  ];
  const kb = opts.webAppUrl
    ? new InlineKeyboard().webApp("Открыть в приложении", `${opts.webAppUrl}/profiles/${id}`)
    : undefined;
  await closePreview(ctx, d, lines.join("\n"), kb);
}

const EDITABLE: EditableField[] = [
  "name",
  "age",
  "height",
  "languages",
  "interests",
  "intro",
  "bio",
  "city",
];

function applyValue(d: Draft, field: EditableField, raw: string): string | null {
  const v = raw.trim();
  const clear = v === "-" || v === "—";
  const f = d.fields;
  switch (field) {
    case "name":
      f.name = v;
      break;
    case "age": {
      const n = parseInt(v, 10);
      if (!n) return "Нужно число, например 24.";
      f.age = n;
      break;
    }
    case "height": {
      if (clear) f.heightCm = null;
      else {
        const n = parseInt(v, 10);
        if (!n) return "Нужно число в сантиметрах, например 170.";
        f.heightCm = n;
      }
      break;
    }
    case "languages":
      f.languages = toLanguages(v);
      break;
    case "interests":
      f.interests = clear ? [] : splitList(v);
      break;
    case "intro":
      d.introManual = !clear;
      f.shortIntro = clear ? "" : v;
      break;
    case "bio":
      f.bio = clear ? "" : v;
      break;
    case "city": {
      const slugs = resolveCities(v);
      if (!slugs.length)
        return `Не знаю такой город. Доступны: ${CITIES.map((c) => c.ru).join(", ")}.`;
      f.citySlug = slugs[0];
      f.citySlugs = slugs;
      break;
    }
  }
  return null;
}

function promptCancel(draftId: string): InlineKeyboard {
  return new InlineKeyboard().text("✖ Отмена", `pf:${draftId}:x`);
}

/** Drop a pending "type a new value" prompt; true if there was one. */
export function cancelIntakePrompt(adminId: number): boolean {
  return awaiting.delete(adminId);
}

/** Open a catalogue profile in the same preview/edit card used for imports. */
export async function startProfileEdit(ctx: Context, p: DBProfile): Promise<void> {
  const chatId = ctx.chat?.id;
  if (!chatId) return;
  sweepDrafts();
  const fields: ProfileFields = {
    name: p.name,
    age: p.age,
    citySlug: p.city_slug,
    citySlugs: p.locations?.map((location) => location.city_slug),
    languages: p.languages ?? [],
    interests: p.interests ?? [],
    heightCm: p.height_cm,
    weightKg: p.weight_kg ?? null,
    bust: p.bust ?? "",
    measurements: p.measurements ?? "",
    details: Array.isArray(p.details) ? p.details : [],
    availability: p.availability,
    travelAvailable: p.travel_available,
    featured: p.featured,
    shortIntro: p.short_intro ?? "",
    bio: p.bio ?? "",
  };
  const d: Draft = {
    id: crypto.randomBytes(4).toString("hex"),
    chatId,
    fields,
    introManual: !!fields.shortIntro.trim(),
    cityRaw: p.city_slug,
    check: normalizeProfile(fields),
    media: [],
    skippedMedia: 0,
    audit: {
      recognized: ["имя", "возраст", "город", "языки", "описание"],
      missing: [],
      suspicious: [],
      sanitized: [],
    },
    source: null,
    existing: { id: p.id, name: p.name, hidden: p.status !== "published" },
    private: p.private,
    operatorId: ctx.from?.id ?? chatId,
    sourceText: "",
    sourceReceivedAt: null,
    publishArmed: false,
    preview: null,
    busy: false,
    fromCatalog: true,
    cityChanged: false,
    createdAt: Date.now(),
  };
  recheck(d);
  drafts.set(d.id, d);
  // A catalogue edit is already an explicit action. Open the fields directly
  // instead of forcing the operator through a second, ambiguous "edit" tap.
  await sendPreview(ctx, d, editKeyboard(d));
  remember(d);
}

export function registerProfileIntake(bot: Bot, opts: IntakeOptions): void {
  bot.command("cancel", async (ctx, next) => {
    if (!opts.isAdmin(ctx.from?.id) || !ctx.from) return next();
    const was = awaiting.delete(ctx.from.id);
    await ctx.reply(was ? "Ок, правка отменена." : "Нечего отменять.");
  });

  bot.on("message", async (ctx, next) => {
    const msg = ctx.message;
    const from = ctx.from?.id;
    if (!from || !opts.isAdmin(from) || msg.web_app_data) return next();
    if (msg.text?.startsWith("/")) return next();

    // A typed value for a field the admin chose to edit.
    let pending = awaiting.get(from);
    if (pending && Date.now() - pending.at > PROMPT_TTL_MS) {
      awaiting.delete(from);
      pending = undefined;
    }
    if (pending && msg.text && !msg.forward_origin) {
      awaiting.delete(from);
      const d = await findDraft(pending.draftId);
      if (!d) {
        await ctx.reply("Черновик устарел — перешлите пост ещё раз.");
        return;
      }
      if (pending.field === "service") {
        const profileId = savedProfileId(d);
        if (!profileId) return;
        // First line is the name; anything below it is the guest-facing description.
        const [first, ...rest] = msg.text.trim().split("\n");
        try {
          const service = await addCustomProfileService({
            title: first,
            description: rest.join("\n").trim(),
            // Added for every model at once — existing profiles and new ones.
            forAll: true,
            profileId,
          });
          await ctx.reply(
            `✅ Услуга «${esc(service.title.ru)}» добавлена и включена у всех анкет — ` +
              "и нынешних, и новых. Для отдельной анкеты её можно выключить нажатием в списке.",
            { parse_mode: "HTML" },
          );
        } catch (e) {
          awaiting.set(from, { ...pending, at: Date.now() });
          await ctx.reply(
            `${e instanceof Error ? e.message : "Не удалось добавить услугу"}. Отправьте другое название.`,
            { reply_markup: promptCancel(pending.draftId) },
          );
          return;
        }
        if (d.preview) {
          await ctx.api
            .editMessageReplyMarkup(d.chatId, d.preview.messageId, {
              reply_markup: new InlineKeyboard(),
            })
            .catch(() => {});
        }
        await sendPreview(ctx, d, await servicesKeyboard(d, profileId));
        remember(d);
        return;
      }
      if (pending.field === "service-rename") {
        const profileId = savedProfileId(d);
        if (!profileId || !pending.slug) return;
        // First line is the new name; the rest is the shared description.
        const [first, ...rest] = msg.text.trim().split("\n");
        try {
          const service = await updateProfileServiceCatalogEntry(pending.slug, {
            title: first,
            description: rest.length ? rest.join("\n").trim() : undefined,
          });
          await ctx.reply(`✅ Услуга переименована в «${esc(service.title.ru)}» у всех анкет.`, {
            parse_mode: "HTML",
          });
        } catch (e) {
          awaiting.set(from, { ...pending, at: Date.now() });
          await ctx.reply(
            `${e instanceof Error ? e.message : "Не удалось переименовать"}. Отправьте другое название.`,
            { reply_markup: promptCancel(pending.draftId) },
          );
          return;
        }
        if (d.preview) {
          await ctx.api
            .editMessageReplyMarkup(d.chatId, d.preview.messageId, {
              reply_markup: new InlineKeyboard(),
            })
            .catch(() => {});
        }
        await sendPreview(ctx, d, await servicesManageKeyboard(d));
        remember(d);
        return;
      }
      const err = applyValue(d, pending.field, msg.text);
      if (err) {
        awaiting.set(from, { ...pending, at: Date.now() });
        await ctx.reply(err, { reply_markup: promptCancel(pending.draftId) });
        return;
      }
      recheck(d);
      // Show the updated card at the bottom of the chat and retire the old one.
      if (d.preview) {
        await ctx.api
          .editMessageReplyMarkup(d.chatId, d.preview.messageId, {
            reply_markup: new InlineKeyboard(),
          })
          .catch(() => {});
      }
      await sendPreview(ctx, d);
      remember(d);
      return;
    }

    const isPost = !!msg.forward_origin || mediaOf(msg) !== null || /[:：]/.test(msg.text ?? "");
    if (!isPost) return next();

    const gid = msg.media_group_id;
    if (!gid) {
      await handlePost(ctx, [msg]);
      return;
    }
    // Albums arrive as separate updates sharing media_group_id: collect them.
    const key = `${msg.chat.id}:${gid}`;
    const bucket = groups.get(key);
    const flush = () => {
      const b = groups.get(key);
      groups.delete(key);
      if (b)
        handlePost(b.ctx, b.messages).catch((e) => {
          console.error("[intake] album failed:", e);
          recordBotError(e);
        });
    };
    if (bucket) {
      bucket.messages.push(msg);
      clearTimeout(bucket.timer);
      bucket.timer = setTimeout(flush, GROUP_WAIT_MS);
    } else {
      groups.set(key, { messages: [msg], ctx, timer: setTimeout(flush, GROUP_WAIT_MS) });
    }
  });

  bot.callbackQuery(/^pf:([0-9a-f]+):(.+)$/, async (ctx) => {
    if (!opts.isAdmin(ctx.from?.id)) return ctx.answerCallbackQuery();
    const [, draftId, action] = ctx.match as RegExpMatchArray;
    const d = await findDraft(draftId);
    if (!d) {
      await ctx.answerCallbackQuery({
        text: "Черновик устарел — перешлите пост ещё раз.",
        show_alert: true,
      });
      return;
    }
    if (d.busy) return ctx.answerCallbackQuery({ text: "Сохраняю…" });

    if (action === "x") {
      awaiting.delete(ctx.from.id);
      await ctx.answerCallbackQuery({ text: "Ввод отменён" });
      await ctx.deleteMessage().catch(() => {});
      return;
    }

    if (action === "pub" || action === "confirm" || action === "draft") {
      if (d.check.errors.length) {
        await ctx.answerCallbackQuery({
          text: `Сначала исправьте: ${d.check.errors.join("; ")}`.slice(0, 200),
          show_alert: true,
        });
        return;
      }
      if (!dbAvailable()) {
        await ctx.answerCallbackQuery({
          text: "БД не подключена (DATABASE_URL) — сохранить некуда.",
          show_alert: true,
        });
        return;
      }
      if (action === "pub") {
        d.publishArmed = true;
        await ctx.answerCallbackQuery({ text: "Проверьте карточку и подтвердите публикацию" });
        await refreshPreview(ctx, d, mainKeyboard(d));
        remember(d);
        return;
      }
      d.busy = true;
      await ctx.answerCallbackQuery({ text: "Сохраняю…" });
      try {
        await publish(ctx, d, action === "confirm" ? "published" : "draft", opts);
        forget(d.id);
        for (const [admin, p] of awaiting) if (p.draftId === d.id) awaiting.delete(admin);
      } catch (e) {
        console.error("[intake] publish failed:", e);
        recordBotError(e);
        await updateImportJob(d.id, {
          status: "failed",
          profileId: d.existing?.id ?? d.persistedId ?? null,
          error: e instanceof Error ? e.message : "Неизвестная ошибка сохранения",
        }).catch((queueError) =>
          console.error("[intake] import queue failure state failed:", queueError),
        );
        d.busy = false;
        await ctx.reply(
          "❌ Не удалось сохранить анкету. Проверьте БД и логи, затем нажмите кнопку ещё раз.",
        );
      }
      return;
    }

    if (action === "cancel") {
      await updateImportJob(d.id, {
        status: "cancelled",
        profileId: d.existing?.id ?? d.persistedId ?? null,
        error: null,
      }).catch((e) => console.error("[intake] import queue cancel failed:", e));
      forget(d.id);
      await ctx.answerCallbackQuery({ text: "Отменено" });
      await closePreview(
        ctx,
        d,
        d.fromCatalog ? "Изменения не сохранены." : "❌ Импорт анкеты отменён.",
      );
      return;
    }

    if (action.startsWith("sv")) {
      const profileId = savedProfileId(d);
      if (!profileId || !dbAvailable()) {
        await ctx.answerCallbackQuery({
          text: "Услуги настраиваются у сохранённой анкеты. Сначала сохраните её (в черновики или опубликуйте).",
          show_alert: true,
        });
        return;
      }
      if (action === "svadd") {
        awaiting.set(ctx.from.id, { draftId: d.id, field: "service", at: Date.now() });
        opts.onPrompt?.(ctx.from.id);
        await ctx.answerCallbackQuery();
        await ctx.reply(
          "Отправьте название новой услуги. Описание для гостя можно добавить со второй строки (необязательно).",
          { reply_markup: promptCancel(d.id) },
        );
        return;
      }
      // The index in "svXXX:N" points into the shared list sorted as it was
      // when the keyboard was drawn; re-read it to resolve the slug now.
      const indexed = /^sv[a-z]*:(\d+)$/.exec(action);
      try {
        if (action === "svc") {
          await ctx.answerCallbackQuery();
          await refreshPreview(ctx, d, await servicesKeyboard(d, profileId));
        } else if (action === "svmg") {
          await ctx.answerCallbackQuery();
          await refreshPreview(ctx, d, await servicesManageKeyboard(d));
        } else if (action.startsWith("sv:")) {
          const catalog = await listProfileServiceCatalog();
          const service = catalog[Number(action.slice(3))];
          if (!service) {
            await ctx.answerCallbackQuery({ text: "Список услуг изменился — обновил." });
          } else {
            const on = await toggleProfileService(profileId, service.slug);
            await ctx.answerCallbackQuery({
              text: `${service.title.ru}: ${on ? "включена" : "выключена"}`.slice(0, 200),
            });
          }
          await refreshPreview(ctx, d, await servicesKeyboard(d, profileId));
        } else if (indexed) {
          const verb = action.slice(0, action.indexOf(":"));
          const index = Number(indexed[1]);
          const catalog = await listProfileServiceCatalog();
          const service = catalog[index];
          if (!service) {
            await ctx.answerCallbackQuery({ text: "Список услуг изменился — обновил." });
            await refreshPreview(ctx, d, await servicesManageKeyboard(d));
          } else if (verb === "svm") {
            const kbService = await serviceActionKeyboard(d, index);
            await ctx.answerCallbackQuery();
            await refreshPreview(ctx, d, kbService ?? (await servicesManageKeyboard(d)));
          } else if (verb === "svren") {
            awaiting.set(ctx.from.id, {
              draftId: d.id,
              field: "service-rename",
              slug: service.slug,
              at: Date.now(),
            });
            opts.onPrompt?.(ctx.from.id);
            await ctx.answerCallbackQuery();
            await ctx.reply(
              `Отправьте новое название для «${service.title.ru}». Описание для гостя — со второй строки (необязательно).`,
              { reply_markup: promptCancel(d.id) },
            );
            return;
          } else if (verb === "svfmt") {
            await updateProfileServiceCatalogEntry(service.slug, {
              includedWithTime: !service.includedWithTime,
            });
            await ctx.answerCallbackQuery({ text: "Формат изменён" });
            await refreshPreview(
              ctx,
              d,
              (await serviceActionKeyboard(d, index)) ?? mainKeyboard(d),
            );
          } else if (verb === "sven") {
            await updateProfileServiceCatalogEntry(service.slug, { enabled: !service.enabled });
            await ctx.answerCallbackQuery({
              text: service.enabled ? "Выключена у всех по умолчанию" : "Включена у всех",
            });
            await refreshPreview(
              ctx,
              d,
              (await serviceActionKeyboard(d, index)) ?? mainKeyboard(d),
            );
          } else if (verb === "svup" || verb === "svdn") {
            const slugs = catalog.map((s) => s.slug);
            const j = verb === "svup" ? index - 1 : index + 1;
            if (j >= 0 && j < slugs.length) {
              [slugs[index], slugs[j]] = [slugs[j], slugs[index]];
              await reorderProfileServiceCatalog(slugs);
            }
            await ctx.answerCallbackQuery({ text: "Порядок изменён" });
            await refreshPreview(ctx, d, (await serviceActionKeyboard(d, j)) ?? mainKeyboard(d));
          } else if (verb === "svdel") {
            await deleteProfileServiceCatalogEntry(service.slug);
            await ctx.answerCallbackQuery({ text: `«${service.title.ru}» удалена` });
            await refreshPreview(ctx, d, await servicesManageKeyboard(d));
          } else {
            await ctx.answerCallbackQuery();
          }
        } else {
          await ctx.answerCallbackQuery();
        }
      } catch (e) {
        console.error("[intake] services failed:", e);
        recordBotError(e);
        await ctx
          .answerCallbackQuery({
            text: e instanceof Error ? e.message : "Не удалось изменить услуги",
            show_alert: true,
          })
          .catch(() => {});
      }
      remember(d);
      return;
    }

    let kb: InlineKeyboard = mainKeyboard(d);
    if (action === "edit") kb = editKeyboard(d);
    else if (action === "back") kb = mainKeyboard(d);
    else if (action === "status") kb = statusKeyboard(d);
    else if (action.startsWith("f:")) {
      const field = action.slice(2) as EditableField;
      if (!EDITABLE.includes(field)) return ctx.answerCallbackQuery();
      if (field === "city") kb = cityKeyboard(d);
      else {
        awaiting.set(ctx.from.id, { draftId: d.id, field, at: Date.now() });
        opts.onPrompt?.(ctx.from.id);
        await ctx.answerCallbackQuery();
        const hint = FIELD_HINT[field] ? ` (${FIELD_HINT[field]})` : "";
        await ctx.reply(`Отправьте новое значение для «${FIELD_LABEL[field]}»${hint}.`, {
          reply_markup: promptCancel(d.id),
        });
        return;
      }
    } else if (action.startsWith("c:")) {
      const slug = action.slice(2);
      if (CITIES.some((c) => c.slug === slug)) {
        d.fields.citySlug = slug;
        d.fields.citySlugs = [slug];
        d.cityChanged = true;
      }
      recheck(d);
      kb = editKeyboard(d);
    } else if (action.startsWith("a:")) {
      const a = action.slice(2) as Availability;
      if (a in AVAILABILITY_RU) d.fields.availability = a;
      recheck(d);
      kb = editKeyboard(d);
    } else if (action === "t:private") {
      d.private = !d.private;
      kb = mainKeyboard(d);
    } else if (action === "t:travel" || action === "t:featured") {
      if (action === "t:travel") d.fields.travelAvailable = !d.fields.travelAvailable;
      else d.fields.featured = !d.fields.featured;
      recheck(d);
      kb = editKeyboard(d);
    }
    await ctx.answerCallbackQuery();
    try {
      await refreshPreview(ctx, d, kb);
    } catch (e) {
      console.error("[intake] refreshPreview failed:", e);
      await sendPreview(ctx, d);
    }
    remember(d);
  });
}
