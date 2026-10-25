import path from "node:path";
import { InlineKeyboard, type Bot, type Context } from "grammy";
import type { InputMediaPhoto } from "grammy/types";
import { CITIES } from "@/lib/cities";
import { LIMITS, MIN_AGE, normalizeProfile, type ProfileFields } from "@/lib/profile-format";
import { adminIdsWith, hasPerm, isOwnerId } from "@/server/telegram-auth";
import {
  addPhoto,
  dbAvailable,
  deletePhotosOf,
  deleteProfile,
  updateProfile,
  insertProfile,
  listPhotos,
  getProfileById,
} from "@/server/db";
import { escapeHtml as esc } from "@/server/inquiry";
import { webAppUrl } from "@/server/webapp-url";
import { savePhoto, deletePhotoFiles } from "@/server/uploads";
import {
  listingsToRemind,
  profileReach,
  reachLine,
  LISTING_DESCRIPTION,
  LISTING_PRODUCTS,
  REPORT_REASONS,
  URGENT_REASONS,
  URGENT_REPORT_QUORUM,
  closeReports,
  contentProblem,
  countOwnListings,
  encodeListingPayload,
  expireListings,
  findListingPayment,
  getListing,
  getListingByToken,
  getListingStats,
  getPartner,
  getProduct,
  isListingPayload,
  listOwnListings,
  listPendingListings,
  listingPrices,
  markListingRefunded,
  newToken,
  parseListingPayload,
  patchListing,
  recordListingPayment,
  reportsByUserSince,
  recordReport,
  setPartnerBlocked,
  upsertPartner,
  type ListingRow,
  partnerKind,
  type PartnerKind,
  type ReportReason,
} from "@/server/listings";
import { mirrorReportToTrust } from "@/server/trust";
import { announceProfile, retractOrAlert } from "@/server/channel";
import {
  PRODUCT_LABEL,
  approveListing,
  botSend,
  grantListing,
  buyKeyboard,
  fmtDate,
  rejectListing,
  resolveReports,
  type RejectCode,
} from "@/server/listing-actions";
import { renderProfileCard } from "./intake";
import { recordBotError } from "./status";
import { sendToGuest } from "@/server/guest-message";
import { isAlreadyRefunded } from "./club";
import { downloadTelegramFile } from "@/server/telegram-file";
import { BRAND } from "@/lib/site";
import {
  EMPTY_CONTACTS,
  VISIBILITY_HINT,
  VISIBILITY_LABEL,
  CONTACT_VISIBILITY,
  contactLines,
  hasContacts,
  isVisibility,
  normalizeTelegram,
  parseContactsText,
  type ContactVisibility,
  type ProfileContacts,
} from "@/lib/contacts";
import { getContacts, saveContacts, setChatEnabled } from "@/server/model-chat";

// Bot side of paid self-placement (see src/server/listings.ts for the rules).
// A model or an agency fills a short form in the bot → the model confirms
// consent from her own account and sends an 18+ document → an admin moderates
// → the owner pays for placement → the profile is published until the paid
// date; a spot at the top is bought the same way.

type Options = { isAdmin: (id?: number) => boolean; webAppUrl: string };

type Step =
  | "kind"
  | "terms"
  | "title"
  | "name"
  | "age"
  | "city"
  | "height"
  | "languages"
  | "bio"
  | "photos"
  | "contacts"
  | "contacts_vis"
  | "preview"
  | "age_doc";

type Photo = { fileId: string; ext: string };

type Wizard = {
  step: Step;
  kind: PartnerKind | null;
  title: string;
  name: string;
  age: number;
  citySlug: string;
  heightCm: number | null;
  languages: string[];
  bio: string;
  photos: Photo[];
  /** Private contacts: never published in the profile text. */
  contacts: ProfileContacts;
  /** Who besides the agency sees the contacts. */
  visibility: ContactVisibility;
  /** Changing only the contacts of this profile (from /my): no re-moderation. */
  contactsOnly: string | null;
  /** Saved profile waiting for the model's 18+ document. */
  profileId: string | null;
  /** Editing this existing profile instead of creating a new one. */
  editId: string | null;
  /** While editing: keep the current photos. */
  keepPhotos: boolean;
  /** While editing: how many photos the profile has now. */
  oldPhotoCount: number;
  photoTimer: ReturnType<typeof setTimeout> | null;
  touched: number;
  /** A reminder about the unfinished form was sent. */
  nudged: boolean;
};

const MAX_PHOTOS = 8;
const AGENCY_LIMIT = 50;
const WIZARD_TTL_MS = 24 * 3600_000;
const SWEEP_MS = 3600_000;
const NUDGE_AFTER_MS = 2 * 3600_000;

const wizards = new Map<number, Wizard>();

const MODERATION_LABEL: Record<string, string> = {
  awaiting_consent: "ждёт согласия модели",
  awaiting_age: "ждёт документ 18+",
  pending: "на модерации",
  approved: "одобрена, ждёт оплаты размещения",
  rejected: "отклонена",
  withdrawn: "снята с публикации",
};

export const RULES_TEXT = [
  "<b>Правила размещения анкет</b>",
  "",
  "1. Только совершеннолетние (18+). Каждая модель подтверждает возраст фото документа. " +
    "Его видит только модератор, он не сохраняется.",
  "2. Каждая модель сама даёт согласие на публикацию со своего Telegram. " +
    "Агентство получает для этого личную ссылку для модели.",
  "3. Только настоящие фото самой модели, без откровенных снимков.",
  "4. Спокойное описание: без интим-услуг, цен и контактов. Контакты для связи " +
    "указываются отдельным шагом и не публикуются: вы сами выбираете, кто их видит.",
  "5. Каждую анкету проверяет модератор. Платить нужно только после одобрения, " +
    "и только за показ анкеты в каталоге, а не за встречи или услуги.",
  "6. Модель может в любой момент снять или удалить анкету командой /my.",
  "7. Клиенты пишут вам в анонимный чат прямо в этом боте: они не видят ваш Telegram, " +
    "вы не видите их. Чат можно выключить, а любого собеседника заблокировать.",
  "",
  "Нажимая «Принимаю», вы соглашаетесь на обработку данных анкеты для её публикации " +
    "(152-ФЗ, GDPR). Данные удаляются по вашей просьбе.",
].join("\n");

const CONSENT_TEXT =
  "Подтверждаю, что мне есть 18 лет, на фото я, и я сама согласна на публикацию этой " +
  "анкеты в каталоге. Я могу снять её в любой момент командой /my.";

function fresh(): Wizard {
  return {
    step: "kind",
    kind: null,
    title: "",
    name: "",
    age: 0,
    citySlug: "",
    heightCm: null,
    languages: [],
    bio: "",
    photos: [],
    contacts: { ...EMPTY_CONTACTS },
    visibility: "chat",
    contactsOnly: null,
    profileId: null,
    editId: null,
    keepPhotos: false,
    oldPhotoCount: 0,
    photoTimer: null,
    touched: Date.now(),
    nudged: false,
  };
}

function fields(w: Wizard): ProfileFields {
  return {
    name: w.name,
    age: w.age,
    citySlug: w.citySlug,
    languages: w.languages,
    interests: [],
    heightCm: w.heightCm,
    availability: "available",
    travelAvailable: true,
    featured: false,
    shortIntro: "",
    bio: w.bio,
  };
}

const cancelKb = () => new InlineKeyboard().text("✖ Отменить", "ls:cancel");

function cityKb(): InlineKeyboard {
  const kb = new InlineKeyboard();
  CITIES.forEach((c, i) => {
    kb.text(c.ru, `ls:city:${c.slug}`);
    if (i % 2 === 1) kb.row();
  });
  return kb.row().text("✖ Отменить", "ls:cancel");
}

function fmt(d: Date | string | null): string {
  if (!d) return "—";
  return new Date(d).toLocaleDateString("ru-RU", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    timeZone: "Europe/Moscow",
  });
}

const cityRu = (slug: string) => CITIES.find((c) => c.slug === slug)?.ru ?? slug;

/** Form order; while editing, «Оставить как было» jumps to the next step. */
const NEXT: Partial<Record<Step, Step>> = {
  name: "age",
  age: "city",
  city: "height",
  height: "languages",
  languages: "bio",
  bio: "photos",
  photos: "contacts",
  contacts: "contacts_vis",
  contacts_vis: "preview",
};

/** The questions of a new form, in order: "Шаг 3 из 9" tells how much is left. */
const FORM_STEPS = Object.keys(NEXT) as Step[];

/** "Шаг 3 из 9 · " before a question of a new form; nothing while editing. */
export function stepPrefix(step: Step, editing: boolean): string {
  const i = FORM_STEPS.indexOf(step);
  return i < 0 || editing ? "" : `Шаг ${i + 1} из ${FORM_STEPS.length} · `;
}

function currentValue(w: Wizard, step: Step): string | null {
  switch (step) {
    case "name":
      return w.name;
    case "age":
      return String(w.age);
    case "city":
      return cityRu(w.citySlug);
    case "height":
      return w.heightCm ? `${w.heightCm} см` : "не указан";
    case "languages":
      return w.languages.join(", ");
    case "bio":
      return w.bio.length > 300 ? w.bio.slice(0, 299) + "…" : w.bio;
    case "photos":
      return `${w.oldPhotoCount} шт.`;
    case "contacts":
      return hasContacts(w.contacts) ? contactLines(w.contacts).join(", ") : "не указаны";
    case "contacts_vis":
      return VISIBILITY_LABEL[w.visibility];
    default:
      return null;
  }
}

/** While editing, every question offers to keep the current answer. */
function kbFor(w: Wizard, kb: InlineKeyboard): InlineKeyboard {
  if (!w.editId && !w.contactsOnly) return kb;
  const k = new InlineKeyboard().text("↪ Оставить как было", "ls:keep");
  for (const row of kb.inline_keyboard) k.row(...row);
  return k;
}

async function ask(ctx: Context, w: Wizard, step: Step): Promise<void> {
  w.step = step;
  w.touched = Date.now();
  const cur = (w.editId || w.contactsOnly) && NEXT[step] ? currentValue(w, step) : null;
  if (cur) await ctx.reply(`Сейчас: ${cur}`);
  const n = stepPrefix(step, !!(w.editId || w.contactsOnly));
  switch (step) {
    case "kind": {
      // Prices up front: a surprise at the payment step loses the partner.
      const prices = await listingPrices();
      const text = [
        `<b>Разместить анкету в каталоге ${BRAND.name}</b>`,
        "Сайт, приложение в Telegram и канал агентства. Клиенты пишут вам в анонимный чат " +
          "прямо в этом боте, а консьерж передаёт заявки.",
        "",
        "<b>Стоимость</b>",
        ...LISTING_PRODUCTS.map((p) => `• ${PRODUCT_LABEL[p.id]}: ${prices[p.id]} ⭐`),
        "Платить нужно только после одобрения модератором.",
        "",
        "Кто вы?",
      ].join("\n");
      await ctx.reply(text, {
        parse_mode: "HTML",
        reply_markup: new InlineKeyboard()
          .text("Я модель", "ls:kind:model")
          .text("Я агентство", "ls:kind:agency")
          .row()
          .text("✖ Отменить", "ls:cancel"),
      });
      return;
    }
    case "terms":
      await ctx.reply(RULES_TEXT, {
        parse_mode: "HTML",
        reply_markup: new InlineKeyboard()
          .text("✅ Принимаю", "ls:terms")
          .text("✖ Отменить", "ls:cancel"),
      });
      return;
    case "title":
      await ctx.reply("Как называется ваше агентство? Одной строкой.", {
        reply_markup: cancelKb(),
      });
      return;
    case "name":
      await ctx.reply(
        n +
          (w.kind === "agency" ? "Имя модели, как его показать в анкете:" : "Ваше имя для анкеты:"),
        { reply_markup: kbFor(w, cancelKb()) },
      );
      return;
    case "age":
      await ctx.reply(
        n + (w.kind === "agency" ? "Возраст модели, числом:" : "Ваш возраст, числом:"),
        {
          reply_markup: kbFor(w, cancelKb()),
        },
      );
      return;
    case "city":
      await ctx.reply(n + (w.kind === "agency" ? "Город, где работает модель:" : "Ваш город:"), {
        reply_markup: kbFor(w, cityKb()),
      });
      return;
    case "height":
      await ctx.reply(n + "Рост в сантиметрах (например, 172):", {
        reply_markup: kbFor(
          w,
          new InlineKeyboard().text("Пропустить", "ls:skip").text("✖ Отменить", "ls:cancel"),
        ),
      });
      return;
    case "languages":
      await ctx.reply(n + "Языки через запятую (например: русский, английский):", {
        reply_markup: kbFor(w, cancelKb()),
      });
      return;
    case "bio":
      await ctx.reply(
        [
          n + "Короткое описание: характер, увлечения, чем интересно провести вечер.",
          `От 30 до ${LIMITS.bio} символов. Без интим-услуг, цен и контактов.`,
        ].join("\n"),
        { reply_markup: kbFor(w, cancelKb()) },
      );
      return;
    case "photos":
      await ctx.reply(
        [
          `${n}Пришлите от 1 до ${MAX_PHOTOS} фото модели (можно альбомом).`,
          "Только настоящие фото, без откровенных снимков. Когда закончите, нажмите «Готово».",
        ].join("\n"),
        {
          reply_markup: kbFor(
            w,
            new InlineKeyboard().text("Готово", "ls:photos").text("✖ Отменить", "ls:cancel"),
          ),
        },
      );
      return;
    case "contacts": {
      const kb = new InlineKeyboard();
      const own = ctx.from?.username ? normalizeTelegram(ctx.from.username) : null;
      if (own) kb.text(`Мой Telegram @${own}`, "ls:ctme").row();
      kb.text("✖ Отменить", "ls:cancel");
      await ctx.reply(
        [
          `${n}<b>Контакты для связи</b>`,
          w.kind === "agency"
            ? "Телеграм, телефон или WhatsApp модели либо агентства."
            : "Ваш Telegram, телефон или WhatsApp.",
          "Пришлите одним сообщением, каждый с новой строки или через запятую. Например:",
          "<code>@alina_m, +7 999 123-45-67, WhatsApp +971 50 123 4567</code>",
          "",
          "🔒 В анкете контакты не публикуются. Следующим шагом вы выберете, кто их видит.",
        ].join("\n"),
        { parse_mode: "HTML", reply_markup: kbFor(w, kb) },
      );
      return;
    }
    case "contacts_vis": {
      const kb = new InlineKeyboard();
      for (const v of CONTACT_VISIBILITY)
        kb.text(
          `${v === w.visibility && (w.editId || w.contactsOnly) ? "• " : ""}${VISIBILITY_LABEL[v]}`,
          `ls:vis:${v}`,
        ).row();
      kb.text("✖ Отменить", "ls:cancel");
      await ctx.reply(
        [
          `${n}<b>Кто видит контакты?</b>`,
          "Агентство видит их всегда. Для клиентов:",
          "",
          ...CONTACT_VISIBILITY.map(
            (v) => `• <b>${VISIBILITY_LABEL[v]}</b>: ${VISIBILITY_HINT[v]}`,
          ),
          "",
          "Рекомендуем первый вариант. Изменить можно в любой момент: /my",
        ].join("\n"),
        { parse_mode: "HTML", reply_markup: kbFor(w, kb) },
      );
      return;
    }
    case "preview": {
      const n = normalizeProfile(fields(w));
      const lines = [
        "📝 <b>Так будет выглядеть анкета</b>",
        "",
        renderProfileCard(n.profile, 600),
        "",
        `<i>Фото: ${w.keepPhotos ? `прежние (${w.oldPhotoCount})` : w.photos.length}</i>`,
        "",
        `🔒 <b>Контакты</b> (не публикуются): ${esc(contactLines(w.contacts).join(", ") || "не указаны")}`,
        `Кто видит: ${VISIBILITY_LABEL[w.visibility]}`,
      ];
      if (w.editId) {
        lines.push(
          "",
          "После отправки анкета уйдёт на повторную модерацию и будет скрыта до решения. " +
            "Оплаченные дни сохраняются." +
            (w.keepPhotos ? "" : " Новые фото потребуют заново подтвердить возраст документом."),
        );
      }
      if (n.errors.length) lines.push(`⛔ ${esc(n.errors.join("; "))}`);
      const kb = new InlineKeyboard();
      if (!n.errors.length) {
        const label =
          w.kind === "model" ? "✅ Подтверждаю и отправляю" : "✅ Отправить на модерацию";
        kb.text(label, "ls:submit").row();
      }
      kb.text("↺ Заполнить заново", "ls:restart").text("✖ Отменить", "ls:cancel");
      await ctx.reply(lines.join("\n"), { parse_mode: "HTML", reply_markup: kb });
      return;
    }
    case "age_doc":
      await ctx.reply(
        [
          "<b>Подтверждение возраста 18+</b>",
          "Пришлите фото документа, где видны фото, имя и дата рождения. Остальное можно закрыть.",
          "Документ увидит только модератор. Мы его не сохраняем: после проверки удаляется даже ссылка на него.",
        ].join("\n"),
        { parse_mode: "HTML", reply_markup: cancelKb() },
      );
      return;
  }
}

function photoOf(ctx: Context): Photo | null {
  const m = ctx.message;
  if (!m) return null;
  if (m.photo?.length) return { fileId: m.photo[m.photo.length - 1].file_id, ext: ".jpg" };
  const doc = m.document;
  if (doc && /^image\/(jpeg|png|webp)$/.test(doc.mime_type ?? "")) {
    const ext = path.extname(doc.file_name ?? "").toLowerCase() || ".jpg";
    return { fileId: doc.file_id, ext };
  }
  return null;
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
    console.error("[listings] download failed:", e);
    return null;
  }
}

/** Text answers of the form. Returns false when the message is not for the form. */
async function onText(ctx: Context, w: Wizard, text: string): Promise<boolean> {
  const t = text.trim();
  switch (w.step) {
    case "title": {
      const bad = contentProblem(t);
      if (!t || t.length > 60 || bad) {
        await ctx.reply(bad ? `Уберите ${bad}.` : "Название от 1 до 60 символов.");
        return true;
      }
      w.title = t;
      await ask(ctx, w, "name");
      return true;
    }
    case "name": {
      const n = normalizeProfile({ ...fields(w), name: t }).profile.name;
      if (!n || contentProblem(t)) {
        await ctx.reply("Только имя, буквами. Например: Алина.");
        return true;
      }
      w.name = n;
      await ask(ctx, w, "age");
      return true;
    }
    case "age": {
      const age = Number(t.replace(/\D/g, ""));
      if (!Number.isInteger(age) || age < 1 || age > 99) {
        await ctx.reply("Напишите возраст числом, например 24.");
        return true;
      }
      if (age < MIN_AGE) {
        wizards.delete(ctx.from!.id);
        await ctx.reply("Анкеты моделей младше 18 лет не принимаются.");
        return true;
      }
      w.age = age;
      await ask(ctx, w, "city");
      return true;
    }
    case "height": {
      const h = Number(t.replace(/\D/g, ""));
      if (!Number.isInteger(h) || h < 140 || h > 200) {
        await ctx.reply("Рост числом от 140 до 200, или нажмите «Пропустить».");
        return true;
      }
      w.heightCm = h;
      await ask(ctx, w, "languages");
      return true;
    }
    case "languages": {
      const { toLanguages } = await import("./parser");
      const langs = toLanguages(t).slice(0, 6);
      if (!langs.length || contentProblem(t)) {
        await ctx.reply("Перечислите языки через запятую.");
        return true;
      }
      w.languages = langs;
      await ask(ctx, w, "bio");
      return true;
    }
    case "bio": {
      const bad = contentProblem(t);
      if (bad) {
        await ctx.reply(`В описании есть ${bad}. Перепишите, пожалуйста.`);
        return true;
      }
      if (t.length < 30 || t.length > LIMITS.bio) {
        await ctx.reply(`Описание от 30 до ${LIMITS.bio} символов, сейчас ${t.length}.`);
        return true;
      }
      w.bio = t;
      await ask(ctx, w, "photos");
      return true;
    }
    case "photos":
      await ctx.reply("Пришлите фото или нажмите «Готово».");
      return true;
    case "contacts": {
      const { contacts, errors } = parseContactsText(t);
      if (errors.length) {
        await ctx.reply(`Проверьте контакты:\n${errors.map((e) => `• ${e}`).join("\n")}`);
        return true;
      }
      if (!hasContacts(contacts)) {
        await ctx.reply("Укажите хотя бы один контакт: Telegram, телефон или WhatsApp.");
        return true;
      }
      w.contacts = contacts;
      await ctx.reply(`Сохранено:\n${contactLines(contacts).join("\n")}`);
      await ask(ctx, w, "contacts_vis");
      return true;
    }
    case "contacts_vis":
      await ctx.reply("Выберите вариант кнопкой выше.");
      return true;
    case "age_doc":
      await ctx.reply("Пришлите именно фото документа.");
      return true;
    default:
      await ctx.reply("Нажмите одну из кнопок выше или /cancel, чтобы выйти.");
      return true;
  }
}

async function onPhoto(ctx: Context, w: Wizard, photo: Photo): Promise<void> {
  if (w.step === "age_doc") {
    await submitAgeDoc(ctx, w, photo);
    return;
  }
  if (w.step !== "photos") {
    await ctx.reply("Фото пригодятся чуть позже. Сначала ответьте на вопрос выше.");
    return;
  }
  // Past the limit the photo is not added; the answer below says so once.
  const extra = w.photos.length >= MAX_PHOTOS;
  if (!extra) w.photos.push(photo);
  w.touched = Date.now();
  // An album arrives as several messages: answer once when it has settled.
  if (w.photoTimer) clearTimeout(w.photoTimer);
  w.photoTimer = setTimeout(() => {
    w.photoTimer = null;
    const full = w.photos.length >= MAX_PHOTOS;
    ctx
      .reply(
        full
          ? `Фото: ${w.photos.length}, это максимум.${extra ? " Лишние фото не добавлены." : ""} Нажмите «Готово».`
          : `Фото: ${w.photos.length}. Пришлите ещё или нажмите «Готово».`,
        { reply_markup: new InlineKeyboard().text("Готово", "ls:photos") },
      )
      .catch((e) => console.warn("[listings] photo ack failed:", (e as Error).message));
  }, 1200);
}

/** Save the form as a hidden profile and start the consent / 18+ steps. */
async function submit(ctx: Context, w: Wizard): Promise<void> {
  const from = ctx.from!;
  const n = normalizeProfile(fields(w));
  if (n.errors.length || !w.kind || !w.photos.length) {
    await ctx.reply("В анкете не хватает данных. Заполните её заново: /join");
    wizards.delete(from.id);
    return;
  }
  await ctx.reply("Сохраняю анкету и фото…");
  const files: string[] = [];
  for (const ph of w.photos) {
    const buf = await downloadFile(ctx, ph.fileId);
    const name = buf && (await savePhoto(buf));
    if (name) files.push(name);
  }
  if (!files.length) {
    await ctx.reply("Не удалось загрузить фото. Попробуйте ещё раз чуть позже: /join");
    wizards.delete(from.id);
    return;
  }
  await upsertPartner({
    userId: from.id,
    username: from.username ?? null,
    kind: w.kind,
    title: w.kind === "agency" ? w.title : n.profile.name,
  });
  const p = n.profile;
  const id = await insertProfile({
    name: p.name,
    age: p.age,
    city_slug: p.citySlug,
    languages: p.languages,
    interests: p.interests,
    short_intro: p.shortIntro,
    bio: p.bio,
    height_cm: p.heightCm,
    availability: p.availability,
    travel_available: p.travelAvailable,
    featured: false,
    // Hidden until moderation and payment.
    status: "draft",
  });
  for (let i = 0; i < files.length; i++) await addPhoto(id, files[i], i);
  await saveContacts(id, w.contacts, w.visibility, from.id);

  if (w.kind === "model") {
    await patchListing(id, {
      owner_tg_id: from.id,
      owner_kind: "model",
      model_tg_id: from.id,
      consent_at: new Date(),
      moderation: "awaiting_age",
    });
    w.profileId = id;
    await ask(ctx, w, "age_doc");
    return;
  }

  const token = newToken();
  await patchListing(id, {
    owner_tg_id: from.id,
    owner_kind: "agency",
    consent_token: token,
    moderation: "awaiting_consent",
  });
  wizards.delete(from.id);
  const link = `https://t.me/${ctx.me.username}?start=c_${token}`;
  await ctx.reply(
    [
      "✅ <b>Анкета сохранена.</b> Она пока скрыта.",
      "",
      `Перешлите эту ссылку модели <b>${esc(p.name)}</b>. Она должна открыть её со своего ` +
        "Telegram, подтвердить согласие на публикацию и прислать документ 18+:",
      link,
      "",
      "После этого анкету проверит модератор. Статус: /my",
    ].join("\n"),
    {
      parse_mode: "HTML",
      link_preview_options: { is_disabled: true },
      reply_markup: new InlineKeyboard().url(
        "📤 Отправить ссылку модели",
        `https://t.me/share/url?url=${encodeURIComponent(link)}&text=${encodeURIComponent(
          `Подтверди, пожалуйста, согласие на публикацию анкеты в ${BRAND.name}`,
        )}`,
      ),
    },
  );
}

async function submitAgeDoc(ctx: Context, w: Wizard, photo: Photo): Promise<void> {
  const from = ctx.from!;
  const l = w.profileId ? await getListing(w.profileId) : null;
  wizards.delete(from.id);
  if (!l || l.model_tg_id !== from.id || l.moderation !== "awaiting_age") {
    await ctx.reply("Эта анкета уже не ждёт документа. Статус: /my");
    return;
  }
  await patchListing(l.id, { age_doc_file_id: photo.fileId, moderation: "pending" });
  await ctx.reply("✅ Документ получен. Анкета ушла на модерацию, ответ придёт сюда. Статус: /my");
  if (l.owner_tg_id && l.owner_tg_id !== from.id) {
    await sendToGuest(
      ctx.api,
      Number(l.owner_tg_id),
      `Модель ${l.name} подтвердила согласие и возраст. Анкета на модерации.`,
    ).catch(() => {});
  }
  await sendModerationCard(ctx, l.id);
}

/** Save contacts changed from /my; admins learn about it, nothing is re-moderated. */
async function finishContacts(ctx: Context, w: Wizard): Promise<void> {
  const uid = ctx.from!.id;
  const id = w.contactsOnly!;
  wizards.delete(uid);
  const l = await getListing(id);
  if (!l || (l.owner_tg_id !== uid && l.model_tg_id !== uid)) {
    await ctx.reply("Анкета не найдена. Список: /my");
    return;
  }
  await saveContacts(id, w.contacts, w.visibility, uid);
  await ctx.reply(
    [
      "✅ Контакты сохранены.",
      ...contactLines(w.contacts),
      `Кто видит: ${VISIBILITY_LABEL[w.visibility]}`,
    ].join("\n"),
  );
  await notifyAdminsText(
    ctx,
    `📇 Контакты анкеты <b>${esc(l.name)}</b> изменены (<code>${uid}</code>): ` +
      `${esc(contactLines(w.contacts).join(", ") || "удалены")} · ${esc(VISIBILITY_LABEL[w.visibility])}`,
  );
}

// ---------- editing ----------

/**
 * The owner can change an approved or rejected profile. A profile the model
 * took down herself stays down unless she is the owner.
 */
function canEdit(l: ListingRow, userId: number): boolean {
  if (l.owner_tg_id !== userId) return false;
  if (l.moderation === "approved" || l.moderation === "rejected") return true;
  return l.moderation === "withdrawn" && l.model_tg_id === userId;
}

async function startEdit(ctx: Context, id: string): Promise<void> {
  const uid = ctx.from!.id;
  const l = await getListing(id);
  const prof = l ? await getProfileById(id) : null;
  if (!l || !prof || !canEdit(l, uid)) {
    await ctx.reply("Эту анкету сейчас нельзя изменить. Статус: /my");
    return;
  }
  const w: Wizard = {
    ...fresh(),
    kind: partnerKind(l.owner_kind) ?? "model",
    editId: id,
    name: prof.name,
    age: prof.age,
    citySlug: prof.city_slug,
    heightCm: prof.height_cm,
    languages: prof.languages,
    bio: prof.bio,
    oldPhotoCount: (await listPhotos(id)).length,
  };
  const saved = await getContacts(id);
  if (saved) {
    const { visibility, ...c } = saved;
    w.contacts = c;
    w.visibility = visibility;
  }
  wizards.set(uid, w);
  await ctx.reply(
    `✏️ <b>Изменение анкеты ${esc(prof.name)}</b>\nНа каждом шаге можно ввести новое значение или оставить как было.`,
    { parse_mode: "HTML" },
  );
  await ask(ctx, w, "name");
}

/** Save an edit and send the profile back to moderation. */
async function submitEdit(ctx: Context, w: Wizard): Promise<void> {
  const uid = ctx.from!.id;
  const id = w.editId!;
  wizards.delete(uid);
  const l = await getListing(id);
  if (!l || !canEdit(l, uid)) {
    await ctx.reply("Эту анкету сейчас нельзя изменить. Статус: /my");
    return;
  }
  const p = normalizeProfile(fields(w)).profile;
  const files: string[] = [];
  if (!w.keepPhotos) {
    await ctx.reply("Сохраняю фото…");
    for (const ph of w.photos) {
      const buf = await downloadFile(ctx, ph.fileId);
      const name = buf && (await savePhoto(buf));
      if (name) files.push(name);
    }
    if (!files.length) {
      await ctx.reply("Не удалось загрузить фото, анкета не изменена. Попробуйте ещё раз: /my");
      return;
    }
  }
  await updateProfile(id, {
    name: p.name,
    age: p.age,
    city_slug: p.citySlug,
    languages: p.languages,
    short_intro: p.shortIntro,
    bio: p.bio,
    height_cm: p.heightCm,
    status: "draft",
  });
  if (files.length) {
    await deletePhotoFiles(await deletePhotosOf(id));
    for (let i = 0; i < files.length; i++) await addPhoto(id, files[i], i);
  }
  await saveContacts(id, w.contacts, w.visibility, uid);
  // New photos (or a rejection over age) need the document again; the doc
  // must match the photos the moderator is looking at.
  const needAge = files.length > 0 || l.moderation_note === "age";
  if (needAge && l.model_tg_id) {
    await patchListing(id, { moderation: "awaiting_age", moderation_note: null });
    if (l.model_tg_id === uid) {
      const doc = { ...fresh(), profileId: id };
      wizards.set(uid, doc);
      await ask(ctx, doc, "age_doc");
    } else {
      await botSend(
        Number(l.model_tg_id),
        `Агентство изменило вашу анкету <b>${esc(p.name)}</b> и обновило фото. ` +
          "Чтобы она снова появилась в каталоге, подтвердите возраст документом.",
        {
          inline_keyboard: [[{ text: "📄 Отправить документ 18+", callback_data: `ls:doc:${id}` }]],
        },
      );
      await ctx.reply(
        "✅ Изменения сохранены. Модели отправлен запрос подтвердить возраст, затем анкета уйдёт на модерацию. Статус: /my",
      );
    }
    return;
  }
  await patchListing(id, { moderation: "pending", moderation_note: null });
  await ctx.reply(
    "✅ Изменения сохранены и отправлены на модерацию. Пока идёт проверка, анкета скрыта. Статус: /my",
  );
  await sendModerationCard(ctx, id, true);
}

// ---------- moderation ----------

function moderationKb(id: string, ownerId: number | null): InlineKeyboard {
  const kb = new InlineKeyboard()
    .text("✅ Одобрить (18+ проверено)", `ls:ok:${id}`)
    .row()
    .text("🎁 Одобрить и опубликовать бесплатно", `ls:free:${id}`)
    .row()
    .text("✖ Фото", `ls:rej:photo:${id}`)
    .text("✖ Текст", `ls:rej:text:${id}`)
    .text("✖ Возраст", `ls:rej:age:${id}`);
  if (ownerId) kb.row().text("⛔ Заблокировать автора", `ls:block:${ownerId}`);
  return kb;
}

async function ownerLine(l: ListingRow): Promise<string> {
  if (!l.owner_tg_id) return "";
  const partner = await getPartner(Number(l.owner_tg_id));
  const kind = l.owner_kind === "agency" ? "агентство" : "модель";
  return `Автор: ${kind}${partner?.title ? ` «${esc(partner.title)}»` : ""} (<code>${l.owner_tg_id}</code>)`;
}

/** Card for every admin: photos, the profile, the 18+ document, decision buttons. */
async function sendModerationCard(
  ctx: Context,
  id: string,
  edited = false,
  // Re-sends from /listings go to whoever asked, not again to every manager
  // (each copy carries the ID document and contacts).
  only?: number,
): Promise<void> {
  const l = await getListing(id);
  const prof = await getProfileById(id);
  if (!l || !prof) return;
  const photos = await listPhotos(id);
  const base = webAppUrl();
  const contacts = await getContacts(id);
  const card = [
    edited ? "✏️ <b>Изменённая анкета на модерацию</b>" : "🛂 <b>Новая анкета на модерацию</b>",
    await ownerLine(l),
    `Модель подтвердила согласие со своего Telegram: <code>${l.model_tg_id ?? "—"}</code>`,
    contacts
      ? `🔒 Контакты (${esc(VISIBILITY_LABEL[contacts.visibility].toLowerCase())}): ${esc(contactLines(contacts).join(", "))}`
      : "🔒 Контакты не указаны",
    "",
    renderProfileCard(
      {
        name: prof.name,
        age: prof.age,
        citySlug: prof.city_slug,
        languages: prof.languages,
        interests: prof.interests,
        heightCm: prof.height_cm,
        availability: prof.availability,
        travelAvailable: prof.travel_available,
        featured: false,
        shortIntro: prof.short_intro,
        bio: prof.bio,
      },
      700,
    ),
    "",
    l.age_doc_file_id
      ? "Проверьте: фото документа совпадает с фото анкеты, по дате рождения есть 18, " +
        "в фото и тексте нет откровенного, цен и контактов."
      : `Возраст уже подтверждён документом ${fmtDate(l.age_verified_at)}, фото не менялись. ` +
        "Проверьте текст: нет откровенного, цен и контактов.",
  ]
    .filter((x) => x !== "")
    .join("\n");
  for (const admin of only !== undefined ? [only] : adminIdsWith("placement")) {
    try {
      if (base && photos.length) {
        const media: InputMediaPhoto[] = photos.slice(0, 10).map((ph) => ({
          type: "photo",
          media: /^https?:\/\//i.test(ph.file_name)
            ? ph.file_name
            : `${base}/uploads/${ph.file_name}`,
        }));
        await ctx.api.sendMediaGroup(admin, media).catch((e) => {
          console.warn("[listings] media group failed:", (e as Error).message);
        });
      }
      if (l.age_doc_file_id) {
        await ctx.api.sendPhoto(admin, l.age_doc_file_id, {
          caption: "Документ 18+ (не хранится, удаляется после решения)",
          protect_content: true,
        });
      }
      await ctx.api.sendMessage(admin, card, {
        parse_mode: "HTML",
        reply_markup: moderationKb(id, l.owner_tg_id ? Number(l.owner_tg_id) : null),
      });
    } catch (e) {
      console.error(`[listings] moderation card to ${admin} failed:`, e);
      recordBotError(e);
    }
  }
}

async function buyKb(id: string, kind: "place" | "top"): Promise<InlineKeyboard> {
  return new InlineKeyboard((await buyKeyboard(id, kind)).inline_keyboard as never);
}

// ---------- owner's list ----------

function listingLine(l: ListingRow): string {
  const live = l.status === "published";
  const parts = [
    `${live ? "🟢" : "⚪️"} <b>${esc(l.name)}</b>, ${l.age} · ${esc(cityRu(l.city_slug))}`,
    live
      ? `${l.private ? "🔒 В закрытом каталоге" : "В каталоге"} до ${fmt(l.listed_until)}`
      : `Статус: ${MODERATION_LABEL[l.moderation ?? ""] ?? "скрыта"}`,
  ];
  if (l.top_until && new Date(l.top_until) > new Date())
    parts.push(`⭐ В топе до ${fmt(l.top_until)}`);
  return parts.join("\n");
}

async function listingKb(
  l: ListingRow,
  userId: number,
  modelCabinetUrl?: string,
): Promise<InlineKeyboard> {
  const kb = new InlineKeyboard();
  const isModel = l.model_tg_id === userId;
  const isOwner = l.owner_tg_id === userId;
  if (isOwner && l.moderation === "approved") {
    for (const row of (await buyKb(l.id, "place")).inline_keyboard) kb.row(...row);
    if (l.status === "published") {
      for (const row of (await buyKb(l.id, "top")).inline_keyboard) kb.row(...row);
    }
  }
  if (canEdit(l, userId)) kb.row().text("✏️ Изменить анкету", `ls:edit:${l.id}`);
  if (isOwner || isModel) {
    kb.row().text("📇 Контакты", `ls:ct:${l.id}`);
    if (isOwner)
      kb.text(l.chat_enabled === false ? "💬 Включить чат" : "🔕 Выключить чат", `ls:chat:${l.id}`);
  }
  if (isModel && l.moderation === "awaiting_age")
    kb.row().text("📄 Отправить документ 18+", `ls:doc:${l.id}`);
  if (l.status === "published") kb.row().text("Снять с публикации", `ls:hide:${l.id}`);
  if (isModel || isOwner) kb.row().text("🗑 Удалить анкету и фото", `ls:del:${l.id}`);
  if (isModel && modelCabinetUrl) {
    kb.row().webApp("⚙️ Кабинет модели", `${modelCabinetUrl.replace(/\/+$/, "")}/studio`);
  }
  return kb;
}

export async function sendMyListings(ctx: Context, modelCabinetUrl?: string): Promise<void> {
  const uid = ctx.from!.id;
  const rows = await listOwnListings(uid);
  if (!rows.length) {
    await ctx.reply("У вас пока нет анкет. Разместить: /join");
    return;
  }
  for (const l of rows) {
    const kb = await listingKb(l, uid, modelCabinetUrl);
    const lines = [listingLine(l)];
    if (l.listed_until) {
      const reach = reachLine(await profileReach(l.id));
      if (reach) lines.push(reach);
    }
    const c = await getContacts(l.id);
    lines.push(
      c
        ? `🔒 Контакты: ${esc(contactLines(c).join(", "))}\nКто видит: ${VISIBILITY_LABEL[c.visibility]}`
        : "🔒 Контакты не указаны: добавьте их кнопкой «Контакты».",
    );
    if (l.owner_tg_id === uid)
      lines.push(
        l.chat_enabled === false
          ? "🔕 Чат с клиентами выключен."
          : "💬 Чат с клиентами включён: сообщения приходят сюда, в бот.",
      );
    if (l.status === "published" && !(l.top_until && new Date(l.top_until) > new Date())) {
      lines.push("Хотите больше заявок? В топе анкету видят первой.");
    }
    await ctx.reply(lines.join("\n"), {
      parse_mode: "HTML",
      reply_markup: kb.inline_keyboard.length ? kb : undefined,
    });
  }
}

// ---------- reports ----------

function reportKb(id: string): InlineKeyboard {
  const kb = new InlineKeyboard();
  for (const [code, label] of Object.entries(REPORT_REASONS)) {
    kb.text(label, `ls:rep:${code}:${id}`).row();
  }
  return kb;
}

function reportAdminKb(id: string, hidden: boolean): InlineKeyboard {
  const kb = new InlineKeyboard();
  if (hidden) kb.text("↩︎ Жалоба ложная, вернуть", `ls:rback:${id}`);
  else kb.text("🙈 Скрыть анкету", `ls:rhide:${id}`);
  return kb
    .row()
    .text("Оставить как есть", `ls:rkeep:${id}`)
    .row()
    .text("🗑 Удалить анкету", `ls:rdel:${id}`);
}

// ---------- registration ----------

/** Start the placement form (/join, ?start=join, the guest menu). */
export async function startJoin(ctx: Context): Promise<void> {
  if (!ctx.from) return;
  if (!dbAvailable()) {
    await ctx.reply("Размещение анкет временно недоступно.");
    return;
  }
  const partner = await getPartner(ctx.from.id);
  if (partner?.blocked) {
    await ctx.reply("Размещение анкет для вас закрыто. Вопросы: напишите агентству.");
    return;
  }
  const w = fresh();
  wizards.set(ctx.from.id, w);
  await ask(ctx, w, "kind");
}

export function registerListings(bot: Bot, opts: Options): void {
  // Moderation and free grants need "placement", as in the panel; re-checked
  // on every tap because old cards outlive a right the owner took away.
  const canPlace = (id?: number) => opts.isAdmin(id) && hasPerm(id!, "placement");

  const startAgeDocument = async (ctx: Context, id: string) => {
    const l = dbAvailable() ? await getListing(id) : null;
    if (!l || l.model_tg_id !== ctx.from?.id || l.moderation !== "awaiting_age") {
      await ctx.reply("Эта анкета уже не ждёт документа или ссылка устарела.");
      return;
    }
    const w = { ...fresh(), profileId: l.id };
    wizards.set(ctx.from!.id, w);
    await ask(ctx, w, "age_doc");
  };

  const startConsent = async (ctx: Context, token: string) => {
    const l = dbAvailable() ? await getListingByToken(token) : null;
    if (!l || l.moderation !== "awaiting_consent") {
      await ctx.reply("Ссылка устарела или уже использована.");
      return;
    }
    if (l.owner_tg_id === ctx.from!.id) {
      await ctx.reply(
        "Эту ссылку должна открыть сама модель со своего Telegram, а не агентство. Перешлите её модели.",
      );
      return;
    }
    const prof = await getProfileById(l.id);
    const partner = l.owner_tg_id ? await getPartner(Number(l.owner_tg_id)) : null;
    await ctx.reply(
      [
        "<b>Согласие на публикацию анкеты</b>",
        `Агентство${partner?.title ? ` «${esc(partner.title)}»` : ""} хочет разместить вашу анкету ` +
          "в каталоге TRUMP CURVES:",
        "",
        prof
          ? `<b>${esc(prof.name)}</b>, ${prof.age} · ${esc(cityRu(prof.city_slug))}\n<i>${esc(prof.short_intro)}</i>`
          : "",
        "",
        RULES_TEXT,
        "",
        `<b>${CONSENT_TEXT}</b>`,
      ].join("\n"),
      {
        parse_mode: "HTML",
        reply_markup: new InlineKeyboard()
          .text("✅ Да, это я, согласна", `ls:agree:${l.id}`)
          .row()
          .text("✖ Нет, не согласна", `ls:refuse:${l.id}`),
      },
    );
  };

  const startReport = async (ctx: Context, id: string) => {
    const prof = dbAvailable() ? await getProfileById(id) : null;
    if (!prof) {
      await ctx.reply("Анкета не найдена.");
      return;
    }
    await ctx.reply(`Пожаловаться на анкету <b>${esc(prof.name)}</b>. Что не так?`, {
      parse_mode: "HTML",
      reply_markup: reportKb(id),
    });
  };

  // Deep links: ?start=join, ?start=c_<token> (model consent),
  // ?start=doc_<id> (age document), ?start=r_<id> (report).
  bot.command("start", async (ctx, next) => {
    const arg = String(ctx.match ?? "");
    if (arg === "join") return startJoin(ctx);
    const c = /^c_([A-Za-z0-9_-]{16})$/.exec(arg);
    if (c) return startConsent(ctx, c[1]);
    const d = /^doc_([0-9a-f-]{36})$/i.exec(arg);
    if (d) return startAgeDocument(ctx, d[1].toLowerCase());
    const r = /^r_([0-9a-f-]{36})$/i.exec(arg);
    if (r) return startReport(ctx, r[1].toLowerCase());
    return next();
  });

  bot.command(["join", "place"], startJoin);

  bot.command("my", async (ctx) => {
    if (!dbAvailable()) return ctx.reply("Сервис временно недоступен.");
    await sendMyListings(ctx, opts.webAppUrl);
  });

  bot.command("cancel", async (ctx, next) => {
    if (!ctx.from || !wizards.has(ctx.from.id)) return next();
    wizards.delete(ctx.from.id);
    await ctx.reply("Отменено. Начать заново: /join");
  });

  // Form answers. Only users in the middle of the form are handled here.
  bot.on("message", async (ctx, next) => {
    const w = ctx.from ? wizards.get(ctx.from.id) : undefined;
    if (!w) return next();
    if (Date.now() - w.touched > WIZARD_TTL_MS) {
      wizards.delete(ctx.from!.id);
      return next();
    }
    const text = ctx.message.text;
    // Commands, payments, refunds and Mini App data are never form answers
    // (the refund notice must reach the refund handler in ./club).
    if (
      text?.startsWith("/") ||
      ctx.message.successful_payment ||
      ctx.message.refunded_payment ||
      ctx.message.web_app_data
    ) {
      return next();
    }
    const photo = photoOf(ctx);
    if (photo) return onPhoto(ctx, w, photo);
    if (text) return void (await onText(ctx, w, text));
    await ctx.reply("Пришлите текст или фото, как просит бот. Выйти: /cancel");
  });

  bot.callbackQuery(
    /^ls:(kind|terms|city|skip|keep|photos|ctme|vis|submit|restart|cancel)(?::(.+))?$/,
    async (ctx) => {
      const [, action, arg] = ctx.match as RegExpMatchArray;
      const uid = ctx.from.id;
      const w = wizards.get(uid);
      await ctx.answerCallbackQuery();
      if (action === "cancel") {
        wizards.delete(uid);
        await ctx.editMessageReplyMarkup().catch(() => {});
        return ctx.reply("Отменено. Начать заново: /join");
      }
      if (!w) return ctx.reply("Форма устарела. Начните заново: /join");
      if (action === "kind" && w.step === "kind" && (arg === "model" || arg === "agency")) {
        w.kind = arg;
        if (arg === "model" && (await countOwnListings(uid)) >= 1) {
          wizards.delete(uid);
          return ctx.reply("У вас уже есть анкета. Управлять ей: /my");
        }
        if (arg === "agency" && (await countOwnListings(uid)) >= AGENCY_LIMIT) {
          wizards.delete(uid);
          return ctx.reply("Достигнут лимит анкет агентства. Напишите менеджеру.");
        }
        await ctx.editMessageReplyMarkup().catch(() => {});
        return ask(ctx, w, "terms");
      }
      if (action === "terms" && w.step === "terms") {
        await ctx.editMessageReplyMarkup().catch(() => {});
        return ask(ctx, w, w.kind === "agency" ? "title" : "name");
      }
      if (action === "city" && w.step === "city" && CITIES.some((c) => c.slug === arg)) {
        w.citySlug = arg!;
        await ctx.editMessageReplyMarkup().catch(() => {});
        return ask(ctx, w, "height");
      }
      if (action === "skip" && w.step === "height") {
        w.heightCm = null;
        return ask(ctx, w, "languages");
      }
      if (action === "keep" && w.contactsOnly && w.step === "contacts_vis") {
        await ctx.editMessageReplyMarkup().catch(() => {});
        return finishContacts(ctx, w);
      }
      if (action === "keep" && (w.editId || w.contactsOnly) && NEXT[w.step]) {
        if (w.step === "photos") {
          w.keepPhotos = true;
          w.photos = [];
          if (w.photoTimer) clearTimeout(w.photoTimer);
          w.photoTimer = null;
        }
        await ctx.editMessageReplyMarkup().catch(() => {});
        return ask(ctx, w, NEXT[w.step]!);
      }
      if (action === "photos" && w.step === "photos") {
        if (!w.photos.length) return ctx.reply("Нужно хотя бы одно фото.");
        w.keepPhotos = false;
        if (w.photoTimer) clearTimeout(w.photoTimer);
        w.photoTimer = null;
        await ctx.editMessageReplyMarkup().catch(() => {});
        return ask(ctx, w, "contacts");
      }
      if (action === "ctme" && w.step === "contacts") {
        const own = ctx.from.username ? normalizeTelegram(ctx.from.username) : null;
        if (!own)
          return ctx.reply("У вас нет имени пользователя в Telegram. Пришлите контакты текстом.");
        w.contacts = { ...EMPTY_CONTACTS, telegram: own };
        await ctx.editMessageReplyMarkup().catch(() => {});
        await ctx.reply(`Сохранено: Telegram @${own}. Телефон можно добавить позже через /my.`);
        return ask(ctx, w, "contacts_vis");
      }
      if (action === "vis" && w.step === "contacts_vis" && isVisibility(arg)) {
        w.visibility = arg;
        await ctx.editMessageReplyMarkup().catch(() => {});
        if (w.contactsOnly) return finishContacts(ctx, w);
        if (w.kind === "model" && !w.editId) await ctx.reply(CONSENT_TEXT);
        return ask(ctx, w, "preview");
      }
      if (action === "restart" && w.editId) {
        return startEdit(ctx, w.editId);
      }
      if (action === "restart") {
        const k = w.kind;
        const t = w.title;
        const nw = { ...fresh(), kind: k, title: t };
        wizards.set(uid, nw);
        return ask(ctx, nw, "name");
      }
      if (action === "submit" && w.step === "preview") {
        await ctx.editMessageReplyMarkup().catch(() => {});
        try {
          await (w.editId ? submitEdit(ctx, w) : submit(ctx, w));
        } catch (e) {
          console.error("[listings] submit failed:", e);
          recordBotError(e);
          wizards.delete(uid);
          await ctx.reply("Не удалось сохранить анкету. Попробуйте позже: /join");
        }
      }
    },
  );

  // No Stars at hand: the partner asks a manager to arrange payment.
  bot.callbackQuery(/^ls:mgr:(place|vip|top):([0-9a-f-]{36})$/, async (ctx) => {
    const [, kind, id] = ctx.match as RegExpMatchArray;
    const l = await getListing(id);
    if (!l || l.owner_tg_id !== ctx.from.id || l.moderation !== "approved") {
      return ctx.answerCallbackQuery({ text: "Анкета сейчас недоступна для оплаты." });
    }
    const who = ctx.from.username ? "@" + esc(ctx.from.username) : esc(ctx.from.first_name);
    const days = kind === "top" ? 7 : 30;
    const what = { place: "размещение", vip: "закрытый каталог", top: "топ" }[kind]!;
    const kb = new InlineKeyboard().text(
      `✅ Оплата получена: ${what} ${days} дн.`,
      `ls:grant:${kind}:${days}:${id}`,
    );
    if (kind === "top") kb.row().text("✅ Топ 30 дн.", `ls:grant:top:30:${id}`);
    // Open placement requested: the manager can still agree the closed one.
    if (kind === "place" && !l.private)
      kb.row().text("🔒 Закрытый каталог 30 дн.", `ls:grant:vip:30:${id}`);
    if (ctx.from.username) kb.row().url("✉️ Написать автору", `https://t.me/${ctx.from.username}`);
    await notifyAdminsText(
      ctx,
      [
        "💬 <b>Оплата размещения через менеджера</b>",
        `Анкета: ${esc(l.name)}, ${l.age} · ${esc(cityRu(l.city_slug))}`,
        `Что: ${{ place: "размещение в каталоге", vip: "размещение в закрытом каталоге", top: "место в топе" }[kind]}`,
        `Автор: ${who} (<code>${ctx.from.id}</code>)`,
        "",
        "Свяжитесь с автором, примите оплату и нажмите кнопку: анкета включится сразу.",
      ].join("\n"),
      kb,
    );
    await ctx.answerCallbackQuery({
      text: "Менеджер получил запрос и напишет вам здесь в Telegram.",
      show_alert: true,
    });
  });

  bot.callbackQuery(/^ls:grant:(place|vip|top):(\d{1,3}):([0-9a-f-]{36})$/, async (ctx) => {
    if (!canPlace(ctx.from.id)) return ctx.answerCallbackQuery({ text: "Недостаточно прав." });
    const [, kind, rawDays, id] = ctx.match as RegExpMatchArray;
    const res = await grantListing(id, kind as "place" | "vip" | "top", Number(rawDays));
    await ctx.answerCallbackQuery({ text: res.message });
    if (res.ok) await markCard(ctx, res.message);
  });

  bot.callbackQuery("ls:resume", async (ctx) => {
    await ctx.answerCallbackQuery();
    const w = wizards.get(ctx.from.id);
    if (!w) return ctx.reply("Форма устарела. Начните заново: /join");
    await ask(ctx, w, w.step);
  });

  // Contacts only (no re-moderation: they are never published in the text).
  bot.callbackQuery(/^ls:ct:([0-9a-f-]{36})$/, async (ctx) => {
    const id = (ctx.match as RegExpMatchArray)[1];
    const l = await getListing(id);
    const uid = ctx.from.id;
    await ctx.answerCallbackQuery();
    if (!l || (l.owner_tg_id !== uid && l.model_tg_id !== uid)) {
      return ctx.reply("Анкета не найдена. Список: /my");
    }
    const w: Wizard = { ...fresh(), kind: partnerKind(l.owner_kind) ?? "model", contactsOnly: id };
    const saved = await getContacts(id);
    if (saved) {
      const { visibility, ...c } = saved;
      w.contacts = c;
      w.visibility = visibility;
    }
    wizards.set(uid, w);
    await ctx.reply(`📇 <b>Контакты анкеты ${esc(l.name)}</b>`, { parse_mode: "HTML" });
    await ask(ctx, w, "contacts");
  });

  bot.callbackQuery(/^ls:chat:([0-9a-f-]{36})$/, async (ctx) => {
    const id = (ctx.match as RegExpMatchArray)[1];
    const l = await getListing(id);
    if (!l || l.owner_tg_id !== ctx.from.id) {
      return ctx.answerCallbackQuery({ text: "Анкета не найдена." });
    }
    const on = l.chat_enabled === false;
    await setChatEnabled(id, on);
    await ctx.answerCallbackQuery({
      text: on
        ? "Чат включён: клиенты снова могут вам писать."
        : "Чат выключен: новые сообщения клиентов не принимаются.",
      show_alert: true,
    });
    await ctx
      .editMessageReplyMarkup({
        reply_markup: await listingKb({ ...l, chat_enabled: on }, ctx.from.id),
      })
      .catch(() => {});
  });

  bot.callbackQuery(/^ls:edit:([0-9a-f-]{36})$/, async (ctx) => {
    await ctx.answerCallbackQuery();
    await startEdit(ctx, (ctx.match as RegExpMatchArray)[1]);
  });

  // The model's answer to an agency's consent link.
  bot.callbackQuery(/^ls:(agree|refuse):([0-9a-f-]{36})$/, async (ctx) => {
    const [, action, id] = ctx.match as RegExpMatchArray;
    const l = await getListing(id);
    await ctx.answerCallbackQuery();
    await ctx.editMessageReplyMarkup().catch(() => {});
    if (!l || l.moderation !== "awaiting_consent" || l.owner_tg_id === ctx.from.id) {
      return ctx.reply("Ссылка устарела или уже использована.");
    }
    if (action === "refuse") {
      // Without consent nothing of hers stays with us.
      await retractOrAlert(id, "deleted");
      await deletePhotoFiles(await deleteProfile(id));
      await ctx.reply("Понятно. Анкета и фото удалены, никто их не увидит.");
      if (l.owner_tg_id) {
        await sendToGuest(
          ctx.api,
          Number(l.owner_tg_id),
          `Модель ${l.name} не дала согласия. Анкета удалена.`,
        ).catch(() => {});
      }
      return;
    }
    await patchListing(id, {
      model_tg_id: ctx.from.id,
      consent_at: new Date(),
      consent_token: null,
      moderation: "awaiting_age",
    });
    const w = { ...fresh(), profileId: id };
    wizards.set(ctx.from.id, w);
    await ask(ctx, w, "age_doc");
  });

  bot.callbackQuery(/^ls:doc:([0-9a-f-]{36})$/, async (ctx) => {
    const id = (ctx.match as RegExpMatchArray)[1];
    const l = await getListing(id);
    await ctx.answerCallbackQuery();
    if (!l || l.model_tg_id !== ctx.from.id || l.moderation !== "awaiting_age") {
      return ctx.reply("Эта анкета уже не ждёт документа.");
    }
    await startAgeDocument(ctx, id);
  });

  // Admin decisions on a moderation card (same logic as the web admin panel).
  bot.callbackQuery(/^ls:(ok|free|rej:(?:photo|text|age)):([0-9a-f-]{36})$/, async (ctx) => {
    if (!canPlace(ctx.from.id)) return ctx.answerCallbackQuery({ text: "Недостаточно прав." });
    const [, action, id] = ctx.match as RegExpMatchArray;
    const res =
      action === "ok" || action === "free"
        ? await approveListing(id, ctx.from.id, action === "free")
        : await rejectListing(id, action.split(":")[1] as RejectCode);
    await ctx.answerCallbackQuery({ text: res.message });
    if (!res.ok) return ctx.editMessageReplyMarkup().catch(() => {});
    await markCard(ctx, res.message);
  });

  bot.callbackQuery(/^ls:block:(\d{1,20})$/, async (ctx) => {
    if (!canPlace(ctx.from.id)) return ctx.answerCallbackQuery({ text: "Недостаточно прав." });
    await setPartnerBlocked(Number((ctx.match as RegExpMatchArray)[1]), true);
    await ctx.answerCallbackQuery({
      text: "Автор заблокирован: новые анкеты он отправить не сможет.",
    });
  });

  // Owner or model: hide or delete.
  bot.callbackQuery(/^ls:(hide|del):([0-9a-f-]{36})$/, async (ctx) => {
    const [, action, id] = ctx.match as RegExpMatchArray;
    const l = await getListing(id);
    const uid = ctx.from.id;
    if (!l || (l.owner_tg_id !== uid && l.model_tg_id !== uid)) {
      return ctx.answerCallbackQuery({ text: "Анкета не найдена." });
    }
    await ctx.answerCallbackQuery();
    await ctx.editMessageReplyMarkup().catch(() => {});
    if (action === "hide") {
      await patchListing(id, { status: "draft", moderation: "withdrawn" });
      await ctx.reply(
        "Анкета снята с публикации. Вернуть её можно только через новую модерацию: /join",
      );
    } else {
      await retractOrAlert(id, "deleted");
      await deletePhotoFiles(await deleteProfile(id));
      await ctx.reply("Анкета и все фото удалены.");
    }
    const other = [l.owner_tg_id, l.model_tg_id].filter((x) => x && x !== uid);
    for (const o of new Set(other)) {
      await sendToGuest(
        ctx.api,
        Number(o),
        `Анкета ${l.name} ${action === "hide" ? "снята с публикации" : "удалена"}.`,
      ).catch(() => {});
    }
    await notifyAdminsText(
      ctx,
      `ℹ️ Анкета <b>${esc(l.name)}</b> ${action === "hide" ? "снята с публикации" : "удалена"} ` +
        `${l.model_tg_id === uid ? "самой моделью" : "автором"} (<code>${uid}</code>).`,
    );
  });

  // Purchases.
  bot.callbackQuery(/^ls:buy:([a-z0-9]+):([0-9a-f-]{36})$/, async (ctx) => {
    const [, pid, id] = ctx.match as RegExpMatchArray;
    const product = getProduct(pid);
    const l = await getListing(id);
    if (!product || !l || l.owner_tg_id !== ctx.from.id) {
      return ctx.answerCallbackQuery({ text: "Анкета не найдена." });
    }
    if (l.moderation !== "approved") {
      return ctx.answerCallbackQuery({ text: "Анкета ещё не одобрена.", show_alert: true });
    }
    if (product.kind === "top" && l.status !== "published") {
      return ctx.answerCallbackQuery({
        text: "Сначала оплатите размещение: в топ можно поднять только опубликованную анкету.",
        show_alert: true,
      });
    }
    await ctx.answerCallbackQuery();
    const stars = (await listingPrices())[product.id];
    await ctx.replyWithInvoice(
      `${product.title}: ${l.name}`.slice(0, 32),
      LISTING_DESCRIPTION,
      encodeListingPayload(product, id, ctx.from.id, stars),
      "XTR",
      [{ label: product.title, amount: stars }],
    );
  });

  // Payments for listings; every other invoice goes on to the club handlers.
  bot.on("pre_checkout_query", async (ctx, next) => {
    const q = ctx.preCheckoutQuery;
    if (!isListingPayload(q.invoice_payload)) return next();
    const payload = parseListingPayload(q.invoice_payload);
    let error: string | null = null;
    if (!payload) error = "Этот счёт устарел. Откройте /my заново.";
    else if (!dbAvailable()) error = "Оплата временно недоступна. Попробуйте позже.";
    else if (q.currency !== "XTR" || q.total_amount !== payload.stars) error = "Неверная сумма.";
    else if (payload.userId !== q.from.id) error = "Этот счёт выписан на другой аккаунт.";
    else if ((await listingPrices())[payload.product.id] !== payload.stars) {
      error = "Цена изменилась. Откройте /my, чтобы увидеть новую.";
    } else {
      const l = await getListing(payload.profileId);
      if (
        !l ||
        l.owner_tg_id !== q.from.id ||
        l.moderation !== "approved" ||
        l.moderation_note === "reported"
      ) {
        error = "Анкета сейчас недоступна для оплаты.";
      } else if (payload.product.kind === "top" && l.status !== "published") {
        error = "Сначала оплатите размещение анкеты.";
      }
    }
    try {
      await (error
        ? ctx.answerPreCheckoutQuery(false, { error_message: error })
        : ctx.answerPreCheckoutQuery(true));
    } catch (e) {
      console.error("[listings] answerPreCheckoutQuery failed:", e);
      recordBotError(e);
    }
  });

  bot.on("message:successful_payment", async (ctx, next) => {
    const sp = ctx.message.successful_payment;
    if (!isListingPayload(sp.invoice_payload)) return next();
    const payload = parseListingPayload(sp.invoice_payload);
    const from = ctx.from;
    if (
      !payload ||
      sp.currency !== "XTR" ||
      sp.total_amount !== payload.stars ||
      payload.userId !== from.id
    ) {
      await notifyAdminsText(
        ctx,
        `⚠️ Оплата размещения с неизвестным счётом от <code>${from.id}</code>: ${sp.total_amount} ` +
          `${esc(sp.currency)}\n<code>${esc(sp.telegram_payment_charge_id)}</code>`,
      );
      return;
    }
    try {
      const res = await recordListingPayment({
        payload,
        username: from.username ?? null,
        stars: sp.total_amount,
        chargeId: sp.telegram_payment_charge_id,
      });
      if (res.duplicate) return;
      const l = await getListing(payload.profileId);
      const isPlace = payload.product.kind === "place";
      const until = isPlace ? res.listedUntil : res.topUntil;
      if (!until) {
        // The profile was hidden, withdrawn or deleted after checkout: nothing
        // went live, so a manager decides (usually a refund).
        await notifyAdminsText(
          ctx,
          `❗️ Оплата размещения получена, но НЕ применена: анкета ${esc(l?.name ?? payload.profileId)} ` +
            `недоступна (скрыта, снята или удалена). Пользователь <code>${from.id}</code>, ` +
            `${sp.total_amount} ⭐, код <code>${esc(sp.telegram_payment_charge_id)}</code>. ` +
            "Верните оплату командой /refund или включите анкету вручную.",
        );
        await ctx.reply(
          "Оплата получена, но анкета сейчас недоступна для показа. Менеджер свяжется с вами: " +
            "вернёт звёзды или включит анкету.",
        );
        return;
      }
      // Posted to the info channel once, the first time it goes live.
      // A closed-catalogue profile is never in the public channel: an earlier
      // post is taken down when it moves there.
      if (isPlace && l?.private) void retractOrAlert(payload.profileId, "closed");
      else if (isPlace) void announceProfile(payload.profileId);
      await ctx.reply(
        isPlace
          ? `✦ <b>Оплачено.</b> Анкета ${esc(l?.name ?? "")} ${l?.private ? "в закрытом каталоге" : "в каталоге"} до <b>${fmt(until)}</b>.`
          : `✦ <b>Оплачено.</b> Анкета ${esc(l?.name ?? "")} в топе до <b>${fmt(until)}</b>.`,
        {
          parse_mode: "HTML",
          reply_markup:
            isPlace && l
              ? await buyKb(l.id, "top")
              : opts.webAppUrl
                ? new InlineKeyboard().webApp(
                    "Открыть анкету",
                    `${opts.webAppUrl}/profiles/${payload.profileId}`,
                  )
                : undefined,
        },
      );
      if (isPlace)
        await ctx.reply("Хотите, чтобы анкету видели первой? Поднимите её в топ кнопками выше.");
      await notifyAdminsText(
        ctx,
        [
          "💫 <b>Оплата размещения анкеты</b>",
          `Анкета: ${esc(l?.name ?? payload.profileId)}`,
          `От: ${from.username ? "@" + esc(from.username) : esc(from.first_name)} (<code>${from.id}</code>)`,
          `${PRODUCT_LABEL[payload.product.id]} · ${sp.total_amount} ⭐ · до ${fmt(until)}`,
          `Код оплаты: <code>${esc(sp.telegram_payment_charge_id)}</code>`,
        ].join("\n"),
      );
    } catch (e) {
      console.error("[listings] recordListingPayment failed:", e);
      recordBotError(e);
      await notifyAdminsText(
        ctx,
        `❗️ Оплата размещения получена, но НЕ сохранена. Пользователь <code>${from.id}</code>, ` +
          `${sp.total_amount} ⭐, код <code>${esc(sp.telegram_payment_charge_id)}</code>. ` +
          "Проверьте БД; при необходимости верните оплату командой /refund.",
      );
      await ctx.reply("Оплата получена. Менеджер включит анкету вручную в ближайшее время.");
    }
  });

  // /refund for listing payments; club payments go on to the club handler.
  bot.command("refund", async (ctx, next) => {
    if (!isOwnerId(ctx.from?.id) || !dbAvailable()) return next();
    const chargeId = ctx.match?.toString().trim();
    const pay = chargeId ? await findListingPayment(chargeId) : null;
    if (!pay) return next();
    if (pay.status === "refunded") return ctx.reply("Эта оплата уже возвращена.");
    try {
      await ctx.api.refundStarPayment(Number(pay.tg_user_id), chargeId!);
    } catch (e) {
      // Already refunded in Telegram: still take the paid days back.
      if (!isAlreadyRefunded(e)) {
        return ctx.reply(`Telegram отклонил возврат: ${(e as Error).message}`);
      }
    }
    await markListingRefunded(chargeId!);
    await ctx.reply(`↩︎ Возвращено ${pay.stars} ⭐, срок уменьшен на ${pay.days} дн.`);
  });

  // Reports from guests.
  bot.callbackQuery(/^ls:rep:([a-z]+):([0-9a-f-]{36})$/, async (ctx) => {
    const [, code, id] = ctx.match as RegExpMatchArray;
    if (!(code in REPORT_REASONS)) return ctx.answerCallbackQuery();
    const reason = code as ReportReason;
    await ctx.answerCallbackQuery();
    await ctx.editMessageReplyMarkup().catch(() => {});
    const prof = await getProfileById(id);
    if (!prof) return ctx.reply("Анкета уже удалена.");
    if ((await reportsByUserSince(ctx.from.id, 24)) >= 5) {
      return ctx.reply("Вы отправили много жалоб. Модератор уже их разбирает.");
    }
    const report = await recordReport({ profileId: id, reporterId: ctx.from.id, reason });
    const urgent = URGENT_REASONS.includes(reason) && prof.status === "published";
    const quorumReached = report.distinctUrgentReporters >= URGENT_REPORT_QUORUM;
    const autoHidden = urgent && quorumReached && report.autoQuarantineAllowed;
    // One report only enters the urgent moderation queue. A quorum is needed
    // before "reported" hides the profile and blocks paid re-publication.
    if (autoHidden) await patchListing(id, { status: "draft", moderation_note: "reported" });
    await ctx.reply(
      report.duplicate
        ? "Эта жалоба уже зарегистрирована. Модератор проверит её."
        : autoHidden
          ? "Спасибо. После нескольких независимых жалоб анкета временно скрыта до решения модератора."
          : urgent
            ? "Спасибо. Жалоба направлена на срочную проверку. Одна жалоба не скрывает анкету автоматически."
            : "Спасибо. Модератор проверит анкету.",
    );
    if (report.duplicate) return;
    // A reviewed (or pending) relationship is challenged too: copy the
    // complaint to the «Доверие» queue. Never let that block the report itself.
    const inTrustQueue = await mirrorReportToTrust(ctx.from.id, id, reason).catch((e) => {
      console.error("[trust] mirror report failed", e);
      return false;
    });
    await notifyAdminsText(
      ctx,
      [
        `🚩 <b>Жалоба на анкету</b> ${esc(prof.name)}, ${prof.age}`,
        `Причина: ${REPORT_REASONS[reason]}`,
        `От: ${ctx.from.username ? "@" + esc(ctx.from.username) : esc(ctx.from.first_name)} (<code>${ctx.from.id}</code>)`,
        autoHidden
          ? `Анкета скрыта автоматически после ${report.distinctUrgentReporters} независимых жалоб.`
          : urgent
            ? `Анкета остаётся видимой до проверки; независимых жалоб: ${report.distinctUrgentReporters}.`
            : `Анкета ${prof.status === "published" ? "видна" : "скрыта"}.`,
        inTrustQueue
          ? "У анкеты есть заявка или отметка проверки связи: жалоба также во вкладке «Доверие»."
          : "",
        `ID: <code>${id}</code>`,
      ]
        .filter(Boolean)
        .join("\n"),
      reportAdminKb(id, autoHidden || prof.status !== "published"),
    );
  });

  bot.callbackQuery(/^ls:r(back|hide|keep|del):([0-9a-f-]{36})$/, async (ctx) => {
    if (!canPlace(ctx.from.id)) return ctx.answerCallbackQuery({ text: "Недостаточно прав." });
    const [, action, id] = ctx.match as RegExpMatchArray;
    if (action === "del" && !isOwnerId(ctx.from.id)) {
      return ctx.answerCallbackQuery({ text: "Удалить анкету может только владелец." });
    }
    const res = await resolveReports(
      id,
      action === "del" ? "delete" : (action as "back" | "hide" | "keep"),
    );
    await ctx.answerCallbackQuery({ text: res.message });
    if (!res.ok) return ctx.editMessageReplyMarkup().catch(() => {});
    await markCard(ctx, res.message);
  });

  // Admin overview: /listings shows numbers and re-sends waiting moderation cards.
  bot.callbackQuery("ls:menu", async (ctx) => {
    if (!canPlace(ctx.from.id)) return ctx.answerCallbackQuery({ text: "Недостаточно прав." });
    await ctx.answerCallbackQuery();
    await sendSummary(ctx);
  });

  bot.command("listings", async (ctx, next) => {
    if (!opts.isAdmin(ctx.from?.id)) return next();
    if (!canPlace(ctx.from?.id)) return ctx.reply("Нет прав на это действие.");
    await sendSummary(ctx);
  });

  startExpirySweep(bot);
}

/** Admin overview: numbers, recent payments, prices; re-sends waiting moderation cards. */
async function sendSummary(ctx: Context): Promise<void> {
  if (!dbAvailable()) {
    await ctx.reply("БД не подключена (DATABASE_URL).");
    return;
  }
  const s = await getListingStats();
  const prices = await listingPrices();
  const recent = s.recent.map(
    (r) =>
      `${r.status === "refunded" ? "↩︎" : "✓"} ${fmt(r.created_at)} · ` +
      `${r.tg_username ? "@" + esc(r.tg_username) : r.tg_user_id} · ` +
      `${PRODUCT_LABEL[r.product] ?? esc(r.product)} · ${r.stars} ⭐\n<code>${esc(r.charge_id)}</code>`,
  );
  await ctx.reply(
    [
      "<b>💫 Платное размещение анкет</b>",
      `Авторов: ${s.partners} · На модерации: ${s.pending}`,
      `Опубликовано: ${s.live} · В топе: ${s.inTop}`,
      `Получено: ${s.paidStars} ⭐ · Открытых жалоб: ${s.openReports}`,
      "",
      recent.length ? "<b>Последние оплаты</b>\n" + recent.join("\n") : "Оплат пока нет.",
      "",
      "<b>Цены</b>",
      ...LISTING_PRODUCTS.map(
        (p) =>
          `${PRODUCT_LABEL[p.id]}: ${prices[p.id]} ⭐ · /set listing_price_${p.id} ${prices[p.id]}`,
      ),
      "Возврат: /refund &lt;код оплаты&gt;",
    ].join("\n"),
    { parse_mode: "HTML" },
  );
  const me = ctx.from?.id;
  for (const l of await listPendingListings()) await sendModerationCard(ctx, l.id, false, me);
}

/** Append the decision to an admin card and drop its buttons. */
async function markCard(ctx: Context, outcome: string): Promise<void> {
  const msg = ctx.callbackQuery?.message;
  const base = (msg && "text" in msg ? msg.text : "") || "";
  const who = ctx.from?.username ? "@" + ctx.from.username : (ctx.from?.first_name ?? "админ");
  await ctx.editMessageText(`${base}\n\n${outcome} · ${who}`).catch(() => {});
}

async function notifyAdminsText(ctx: Context, text: string, kb?: InlineKeyboard): Promise<void> {
  for (const id of adminIdsWith("placement")) {
    await ctx.api
      .sendMessage(id, text, { parse_mode: "HTML", reply_markup: kb })
      .catch((e) => console.warn(`[listings] admin ${id} not notified:`, (e as Error).message));
  }
}

let sweepTimer: ReturnType<typeof setInterval> | undefined;

/** Hourly: hide profiles whose paid time ended, remind owners before the end. */
function startExpirySweep(bot: Bot): void {
  if (sweepTimer || !dbAvailable()) return;
  const run = async () => {
    try {
      for (const l of await expireListings()) {
        if (!l.owner_tg_id) continue;
        const prices = await listingPrices();
        const p = LISTING_PRODUCTS.find((x) => x.kind === "place")!;
        await sendToGuest(
          bot.api,
          Number(l.owner_tg_id),
          `Срок размещения анкеты <b>${esc(l.name)}</b> закончился, она скрыта. Продлить:`,
          {
            parse_mode: "HTML",
            reply_markup: new InlineKeyboard().text(
              `${PRODUCT_LABEL[p.id]} · ${prices[p.id]} ⭐`,
              `ls:buy:${p.id}:${l.id}`,
            ),
          },
        ).catch(() => {});
      }
      const { place, top, unpaid } = await listingsToRemind();
      for (const l of unpaid) {
        await botSend(
          Number(l.owner_tg_id),
          `Анкета <b>${esc(l.name)}</b> одобрена, но ещё не видна клиентам. ` +
            "Оплатите размещение, и она сразу появится в каталоге:",
          await buyKeyboard(l.id, "place"),
        );
      }
      for (const l of place) {
        const reach = reachLine(await profileReach(l.id));
        await botSend(
          Number(l.owner_tg_id),
          `⏳ Размещение анкеты <b>${esc(l.name)}</b> заканчивается ${fmt(l.listed_until)}. ` +
            (reach ? `\n${reach}\n` : "") +
            "Продлите заранее, чтобы анкета не пропала из каталога:",
          await buyKeyboard(l.id, "place"),
        );
      }
      for (const l of top) {
        await botSend(
          Number(l.owner_tg_id),
          `⏳ Анкета <b>${esc(l.name)}</b> выйдет из топа ${fmt(l.top_until)}. Продлить топ:`,
          await buyKeyboard(l.id, "top"),
        );
      }
      const now = Date.now();
      for (const [id, w] of wizards) {
        if (now - w.touched > WIZARD_TTL_MS) {
          wizards.delete(id);
        } else if (!w.nudged && now - w.touched > NUDGE_AFTER_MS && w.step !== "kind") {
          // One gentle reminder for a form left halfway.
          w.nudged = true;
          await botSend(
            id,
            w.step === "age_doc"
              ? "Осталось прислать фото документа 18+, и анкета уйдёт на модерацию."
              : "Вы не закончили анкету. Ответы сохранены, можно продолжить с того же места.",
            { inline_keyboard: [[{ text: "Продолжить", callback_data: "ls:resume" }]] },
          );
        }
      }
    } catch (e) {
      console.error("[listings] expiry sweep failed:", e);
    }
  };
  setTimeout(() => void run(), 30_000).unref?.();
  sweepTimer = setInterval(() => void run(), SWEEP_MS);
  sweepTimer.unref?.();
}
