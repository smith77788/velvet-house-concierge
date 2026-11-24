import path from "node:path";
import { InlineKeyboard, type Bot, type Context } from "grammy";
import type { InputMediaPhoto } from "grammy/types";
import { CITIES, languageLabel } from "@/lib/cities";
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
import { escapeHtml as esc, guestLocale } from "@/server/inquiry";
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
  partnerLang,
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
  visibilityHint,
  visibilityLabel,
  hasContacts,
  isVisibility,
  normalizeTelegram,
  parseContactsText,
  type ContactVisibility,
  type ProfileContacts,
} from "@/lib/contacts";
import { getContacts, saveContacts, setChatEnabled } from "@/server/model-chat";
import {
  CONSENT,
  LISTING_INVOICE_DESCRIPTION,
  LISTING_TEXTS,
  PRODUCT_NAMES,
  REPORT_REASON_TEXT,
  RULES,
  type ListingTexts,
  type PartnerLang,
} from "@/lib/listing-texts";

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

/** Russian rules, kept for callers and tests that read them directly. */
export const RULES_TEXT = RULES.ru;

/** The partner's language from the update they sent. */
const langOf = (ctx: Context): PartnerLang => guestLocale(ctx.from?.language_code);
const textsOf = (ctx: Context): ListingTexts => LISTING_TEXTS[langOf(ctx)];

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

const cancelKb = (t: ListingTexts) => new InlineKeyboard().text(t.cancelBtn, "ls:cancel");

function cityKb(lang: PartnerLang): InlineKeyboard {
  const kb = new InlineKeyboard();
  CITIES.forEach((c, i) => {
    kb.text(c[lang], `ls:city:${c.slug}`);
    if (i % 2 === 1) kb.row();
  });
  return kb.row().text(LISTING_TEXTS[lang].cancelBtn, "ls:cancel");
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
const cityIn = (slug: string, lang: PartnerLang) =>
  CITIES.find((c) => c.slug === slug)?.[lang] ?? slug;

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
export function stepPrefix(step: Step, editing: boolean, lang: PartnerLang = "ru"): string {
  const i = FORM_STEPS.indexOf(step);
  return i < 0 || editing ? "" : LISTING_TEXTS[lang].step(i + 1, FORM_STEPS.length);
}

function currentValue(w: Wizard, step: Step, lang: PartnerLang): string | null {
  const t = LISTING_TEXTS[lang];
  switch (step) {
    case "name":
      return w.name;
    case "age":
      return String(w.age);
    case "city":
      return cityIn(w.citySlug, lang);
    case "height":
      return w.heightCm ? `${w.heightCm} ${t.cm}` : t.notSet;
    case "languages":
      return w.languages.map((x) => languageLabel(x, lang)).join(", ");
    case "bio":
      return w.bio.length > 300 ? w.bio.slice(0, 299) + "…" : w.bio;
    case "photos":
      return t.pcs(w.oldPhotoCount);
    case "contacts":
      return hasContacts(w.contacts) ? contactLines(w.contacts, lang).join(", ") : t.noneContacts;
    case "contacts_vis":
      return visibilityLabel(w.visibility, lang);
    default:
      return null;
  }
}

/** While editing, every question offers to keep the current answer. */
function kbFor(w: Wizard, kb: InlineKeyboard, t: ListingTexts): InlineKeyboard {
  if (!w.editId && !w.contactsOnly) return kb;
  const k = new InlineKeyboard().text(t.keepBtn, "ls:keep");
  for (const row of kb.inline_keyboard) k.row(...row);
  return k;
}

async function ask(ctx: Context, w: Wizard, step: Step): Promise<void> {
  w.step = step;
  w.touched = Date.now();
  const lang = langOf(ctx);
  const t = LISTING_TEXTS[lang];
  const cur = (w.editId || w.contactsOnly) && NEXT[step] ? currentValue(w, step, lang) : null;
  if (cur) await ctx.reply(t.current(cur));
  const n = stepPrefix(step, !!(w.editId || w.contactsOnly), lang);
  switch (step) {
    case "kind": {
      // Prices up front: a surprise at the payment step loses the partner.
      const prices = await listingPrices();
      const text = [
        t.joinTitle(BRAND.name),
        t.joinIntro,
        "",
        t.priceHead,
        ...LISTING_PRODUCTS.map((p) => `• ${PRODUCT_NAMES[lang][p.id]}: ${prices[p.id]} ⭐`),
        t.payAfter,
        "",
        t.whoAreYou,
      ].join("\n");
      await ctx.reply(text, {
        parse_mode: "HTML",
        reply_markup: new InlineKeyboard()
          .text(t.iModel, "ls:kind:model")
          .text(t.iAgency, "ls:kind:agency")
          .row()
          .text(t.cancelBtn, "ls:cancel"),
      });
      return;
    }
    case "terms":
      await ctx.reply(RULES[lang], {
        parse_mode: "HTML",
        reply_markup: new InlineKeyboard()
          .text(t.acceptBtn, "ls:terms")
          .text(t.cancelBtn, "ls:cancel"),
      });
      return;
    case "title":
      await ctx.reply(t.askTitle, { reply_markup: cancelKb(t) });
      return;
    case "name":
      await ctx.reply(n + t.askName(w.kind), { reply_markup: kbFor(w, cancelKb(t), t) });
      return;
    case "age":
      await ctx.reply(n + t.askAge(w.kind), { reply_markup: kbFor(w, cancelKb(t), t) });
      return;
    case "city":
      await ctx.reply(n + t.askCity(w.kind), { reply_markup: kbFor(w, cityKb(lang), t) });
      return;
    case "height":
      await ctx.reply(n + t.askHeight, {
        reply_markup: kbFor(
          w,
          new InlineKeyboard().text(t.skipBtn, "ls:skip").text(t.cancelBtn, "ls:cancel"),
          t,
        ),
      });
      return;
    case "languages":
      await ctx.reply(n + t.askLanguages, { reply_markup: kbFor(w, cancelKb(t), t) });
      return;
    case "bio":
      await ctx.reply(n + t.askBio(LIMITS.bio), { reply_markup: kbFor(w, cancelKb(t), t) });
      return;
    case "photos":
      await ctx.reply(n + t.askPhotos(MAX_PHOTOS), {
        reply_markup: kbFor(
          w,
          new InlineKeyboard().text(t.doneBtn, "ls:photos").text(t.cancelBtn, "ls:cancel"),
          t,
        ),
      });
      return;
    case "contacts": {
      const kb = new InlineKeyboard();
      const own = ctx.from?.username ? normalizeTelegram(ctx.from.username) : null;
      if (own) kb.text(t.myTelegramBtn(own), "ls:ctme").row();
      kb.text(t.cancelBtn, "ls:cancel");
      await ctx.reply(
        [
          `${n}${t.contactsHead}`,
          t.contactsWho(w.kind),
          t.contactsHow,
          "<code>@alina_m, +7 999 123-45-67, WhatsApp +971 50 123 4567</code>",
          "",
          t.contactsPrivate,
        ].join("\n"),
        { parse_mode: "HTML", reply_markup: kbFor(w, kb, t) },
      );
      return;
    }
    case "contacts_vis": {
      const kb = new InlineKeyboard();
      for (const v of CONTACT_VISIBILITY)
        kb.text(
          `${v === w.visibility && (w.editId || w.contactsOnly) ? "• " : ""}${visibilityLabel(v, lang)}`,
          `ls:vis:${v}`,
        ).row();
      kb.text(t.cancelBtn, "ls:cancel");
      await ctx.reply(
        [
          `${n}${t.visHead}`,
          t.visAgency,
          "",
          ...CONTACT_VISIBILITY.map(
            (v) => `• <b>${visibilityLabel(v, lang)}</b>: ${visibilityHint(v, lang)}`,
          ),
          "",
          t.visRecommend,
        ].join("\n"),
        { parse_mode: "HTML", reply_markup: kbFor(w, kb, t) },
      );
      return;
    }
    case "preview": {
      const n = normalizeProfile(fields(w));
      const lines = [
        t.previewHead,
        "",
        renderProfileCard(n.profile, 600, lang),
        "",
        t.previewPhotos(
          w.keepPhotos ? t.previewOldPhotos(w.oldPhotoCount) : String(w.photos.length),
        ),
        "",
        t.previewContacts(esc(contactLines(w.contacts, lang).join(", ") || t.noneContacts)),
        t.whoSees(visibilityLabel(w.visibility, lang)),
      ];
      if (w.editId) lines.push("", t.previewEdit(w.keepPhotos));
      if (n.errors.length) lines.push(`⛔ ${esc(n.errors.join("; "))}`);
      const kb = new InlineKeyboard();
      if (!n.errors.length) {
        const label = w.kind === "model" ? t.submitModelBtn : t.submitAgencyBtn;
        kb.text(label, "ls:submit").row();
      }
      kb.text(t.restartBtn, "ls:restart").text(t.cancelBtn, "ls:cancel");
      await ctx.reply(lines.join("\n"), { parse_mode: "HTML", reply_markup: kb });
      return;
    }
    case "age_doc":
      await ctx.reply(t.ageDoc, { parse_mode: "HTML", reply_markup: cancelKb(t) });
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
  const lang = langOf(ctx);
  const tx = LISTING_TEXTS[lang];
  switch (w.step) {
    case "title": {
      const bad = contentProblem(t, lang);
      if (!t || t.length > 60 || bad) {
        await ctx.reply(bad ? tx.removeIt(bad) : tx.titleLen);
        return true;
      }
      w.title = t;
      await ask(ctx, w, "name");
      return true;
    }
    case "name": {
      const n = normalizeProfile({ ...fields(w), name: t }).profile.name;
      if (!n || contentProblem(t)) {
        await ctx.reply(tx.nameOnly);
        return true;
      }
      w.name = n;
      await ask(ctx, w, "age");
      return true;
    }
    case "age": {
      const age = Number(t.replace(/\D/g, ""));
      if (!Number.isInteger(age) || age < 1 || age > 99) {
        await ctx.reply(tx.ageNumber);
        return true;
      }
      if (age < MIN_AGE) {
        wizards.delete(ctx.from!.id);
        await ctx.reply(tx.underage);
        return true;
      }
      w.age = age;
      await ask(ctx, w, "city");
      return true;
    }
    case "height": {
      const h = Number(t.replace(/\D/g, ""));
      if (!Number.isInteger(h) || h < 140 || h > 200) {
        await ctx.reply(tx.heightRange);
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
        await ctx.reply(tx.listLanguages);
        return true;
      }
      w.languages = langs;
      await ask(ctx, w, "bio");
      return true;
    }
    case "bio": {
      const bad = contentProblem(t, lang);
      if (bad) {
        await ctx.reply(tx.bioHas(bad));
        return true;
      }
      if (t.length < 30 || t.length > LIMITS.bio) {
        await ctx.reply(tx.bioLen(LIMITS.bio, t.length));
        return true;
      }
      w.bio = t;
      await ask(ctx, w, "photos");
      return true;
    }
    case "photos":
      await ctx.reply(tx.sendPhotoOrDone);
      return true;
    case "contacts": {
      const { contacts, errors } = parseContactsText(t, lang);
      if (errors.length) {
        await ctx.reply(tx.checkContacts(errors));
        return true;
      }
      if (!hasContacts(contacts)) {
        await ctx.reply(tx.oneContact);
        return true;
      }
      w.contacts = contacts;
      await ctx.reply(tx.saved(contactLines(contacts, lang)));
      await ask(ctx, w, "contacts_vis");
      return true;
    }
    case "contacts_vis":
      await ctx.reply(tx.pickAbove);
      return true;
    case "age_doc":
      await ctx.reply(tx.docPhotoOnly);
      return true;
    default:
      await ctx.reply(tx.pressAbove);
      return true;
  }
}

async function onPhoto(ctx: Context, w: Wizard, photo: Photo): Promise<void> {
  if (w.step === "age_doc") {
    await submitAgeDoc(ctx, w, photo);
    return;
  }
  const tx = textsOf(ctx);
  if (w.step !== "photos") {
    await ctx.reply(tx.photosLater);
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
      .reply(full ? tx.photosFull(w.photos.length, extra) : tx.photosMore(w.photos.length), {
        reply_markup: new InlineKeyboard().text(tx.doneBtn, "ls:photos"),
      })
      .catch((e) => console.warn("[listings] photo ack failed:", (e as Error).message));
  }, 1200);
}

/** Save the form as a hidden profile and start the consent / 18+ steps. */
async function submit(ctx: Context, w: Wizard): Promise<void> {
  const from = ctx.from!;
  const tx = textsOf(ctx);
  const n = normalizeProfile(fields(w));
  if (n.errors.length || !w.kind || !w.photos.length) {
    await ctx.reply(tx.missingData);
    wizards.delete(from.id);
    return;
  }
  await ctx.reply(tx.saving);
  const files: string[] = [];
  for (const ph of w.photos) {
    const buf = await downloadFile(ctx, ph.fileId);
    const name = buf && (await savePhoto(buf));
    if (name) files.push(name);
  }
  if (!files.length) {
    await ctx.reply(tx.photoUploadFailed);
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
  await ctx.reply(tx.agencySaved(esc(p.name), link), {
    parse_mode: "HTML",
    link_preview_options: { is_disabled: true },
    reply_markup: new InlineKeyboard().url(
      tx.shareLinkBtn,
      `https://t.me/share/url?url=${encodeURIComponent(link)}&text=${encodeURIComponent(
        tx.shareLinkText(BRAND.name),
      )}`,
    ),
  });
}

async function submitAgeDoc(ctx: Context, w: Wizard, photo: Photo): Promise<void> {
  const from = ctx.from!;
  const tx = textsOf(ctx);
  const l = w.profileId ? await getListing(w.profileId) : null;
  wizards.delete(from.id);
  if (!l || l.model_tg_id !== from.id || l.moderation !== "awaiting_age") {
    await ctx.reply(tx.notAwaitingDoc);
    return;
  }
  await patchListing(l.id, { age_doc_file_id: photo.fileId, moderation: "pending" });
  await ctx.reply(tx.docReceived);
  if (l.owner_tg_id && l.owner_tg_id !== from.id) {
    await sendToGuest(
      ctx.api,
      Number(l.owner_tg_id),
      LISTING_TEXTS[await partnerLang(Number(l.owner_tg_id))].modelConfirmed(l.name),
    ).catch(() => {});
  }
  await sendModerationCard(ctx, l.id);
}

/** Save contacts changed from /my; admins learn about it, nothing is re-moderated. */
async function finishContacts(ctx: Context, w: Wizard): Promise<void> {
  const uid = ctx.from!.id;
  const id = w.contactsOnly!;
  const lang = langOf(ctx);
  const tx = LISTING_TEXTS[lang];
  wizards.delete(uid);
  const l = await getListing(id);
  if (!l || (l.owner_tg_id !== uid && l.model_tg_id !== uid)) {
    await ctx.reply(tx.notFoundList);
    return;
  }
  await saveContacts(id, w.contacts, w.visibility, uid);
  await ctx.reply(
    [
      tx.contactsSaved,
      ...contactLines(w.contacts, lang),
      tx.whoSees(visibilityLabel(w.visibility, lang)),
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
  const tx = textsOf(ctx);
  const l = await getListing(id);
  const prof = l ? await getProfileById(id) : null;
  if (!l || !prof || !canEdit(l, uid)) {
    await ctx.reply(tx.cannotEdit);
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
  await ctx.reply(tx.editHead(esc(prof.name)), { parse_mode: "HTML" });
  await ask(ctx, w, "name");
}

/** Save an edit and send the profile back to moderation. */
async function submitEdit(ctx: Context, w: Wizard): Promise<void> {
  const uid = ctx.from!.id;
  const id = w.editId!;
  const tx = textsOf(ctx);
  wizards.delete(uid);
  const l = await getListing(id);
  if (!l || !canEdit(l, uid)) {
    await ctx.reply(tx.cannotEdit);
    return;
  }
  const p = normalizeProfile(fields(w)).profile;
  const files: string[] = [];
  if (!w.keepPhotos) {
    await ctx.reply(tx.savingPhotos);
    for (const ph of w.photos) {
      const buf = await downloadFile(ctx, ph.fileId);
      const name = buf && (await savePhoto(buf));
      if (name) files.push(name);
    }
    if (!files.length) {
      await ctx.reply(tx.editPhotoFailed);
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
      const mt = LISTING_TEXTS[await partnerLang(Number(l.model_tg_id))];
      await botSend(Number(l.model_tg_id), mt.agencyEditedPhotos(esc(p.name)), {
        inline_keyboard: [[{ text: mt.sendDocBtn, callback_data: `ls:doc:${id}` }]],
      });
      await ctx.reply(tx.editSavedAskModel);
    }
    return;
  }
  await patchListing(id, { moderation: "pending", moderation_note: null });
  await ctx.reply(tx.editSaved);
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

async function buyKb(
  id: string,
  kind: "place" | "top",
  lang: PartnerLang = "ru",
): Promise<InlineKeyboard> {
  return new InlineKeyboard((await buyKeyboard(id, kind, lang)).inline_keyboard as never);
}

// ---------- owner's list ----------

function listingLine(l: ListingRow, lang: PartnerLang): string {
  const t = LISTING_TEXTS[lang];
  const live = l.status === "published";
  const parts = [
    `${live ? "🟢" : "⚪️"} <b>${esc(l.name)}</b>, ${l.age} · ${esc(cityIn(l.city_slug, lang))}`,
    live
      ? `${l.private ? t.inClosed : t.inCatalogue} ${t.until(fmt(l.listed_until))}`
      : t.status(t.moderation[l.moderation ?? ""] ?? t.hidden),
  ];
  if (l.top_until && new Date(l.top_until) > new Date()) parts.push(t.topUntil(fmt(l.top_until)));
  return parts.join("\n");
}

async function listingKb(
  l: ListingRow,
  userId: number,
  lang: PartnerLang,
  modelCabinetUrl?: string,
): Promise<InlineKeyboard> {
  const t = LISTING_TEXTS[lang];
  const kb = new InlineKeyboard();
  const isModel = l.model_tg_id === userId;
  const isOwner = l.owner_tg_id === userId;
  if (isOwner && l.moderation === "approved") {
    for (const row of (await buyKb(l.id, "place", lang)).inline_keyboard) kb.row(...row);
    if (l.status === "published") {
      for (const row of (await buyKb(l.id, "top", lang)).inline_keyboard) kb.row(...row);
    }
  }
  if (canEdit(l, userId)) kb.row().text(t.editBtn, `ls:edit:${l.id}`);
  if (isOwner || isModel) {
    kb.row().text(t.contactsBtn, `ls:ct:${l.id}`);
    if (isOwner) kb.text(l.chat_enabled === false ? t.chatOnBtn : t.chatOffBtn, `ls:chat:${l.id}`);
  }
  if (isModel && l.moderation === "awaiting_age") kb.row().text(t.sendDocBtn, `ls:doc:${l.id}`);
  if (l.status === "published") kb.row().text(t.hideBtn, `ls:hide:${l.id}`);
  if (isModel || isOwner) kb.row().text(t.deleteBtn, `ls:del:${l.id}`);
  if (isModel && modelCabinetUrl) {
    kb.row().webApp(t.cabinetBtn, `${modelCabinetUrl.replace(/\/+$/, "")}/studio`);
  }
  return kb;
}

export async function sendMyListings(ctx: Context, modelCabinetUrl?: string): Promise<void> {
  const uid = ctx.from!.id;
  const lang = langOf(ctx);
  const t = LISTING_TEXTS[lang];
  const rows = await listOwnListings(uid);
  if (!rows.length) {
    await ctx.reply(t.noListings);
    return;
  }
  for (const l of rows) {
    const kb = await listingKb(l, uid, lang, modelCabinetUrl);
    const lines = [listingLine(l, lang)];
    if (l.listed_until) {
      const reach = reachLine(await profileReach(l.id), 30, lang);
      if (reach) lines.push(reach);
    }
    const c = await getContacts(l.id);
    lines.push(
      c
        ? t.contactsLine(esc(contactLines(c, lang).join(", ")), visibilityLabel(c.visibility, lang))
        : t.noContactsLine,
    );
    if (l.owner_tg_id === uid) lines.push(l.chat_enabled === false ? t.chatOff : t.chatOn);
    if (l.status === "published" && !(l.top_until && new Date(l.top_until) > new Date())) {
      lines.push(t.wantTop);
    }
    await ctx.reply(lines.join("\n"), {
      parse_mode: "HTML",
      reply_markup: kb.inline_keyboard.length ? kb : undefined,
    });
  }
}

// ---------- reports ----------

function reportKb(id: string, lang: PartnerLang): InlineKeyboard {
  const kb = new InlineKeyboard();
  for (const code of Object.keys(REPORT_REASONS)) {
    kb.text(REPORT_REASON_TEXT[lang][code], `ls:rep:${code}:${id}`).row();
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
  const t = textsOf(ctx);
  if (!dbAvailable()) {
    await ctx.reply(t.joinUnavailable);
    return;
  }
  const partner = await getPartner(ctx.from.id);
  if (partner?.blocked) {
    await ctx.reply(t.joinBlocked);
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
      await ctx.reply(textsOf(ctx).docStale);
      return;
    }
    const w = { ...fresh(), profileId: l.id };
    wizards.set(ctx.from!.id, w);
    await ask(ctx, w, "age_doc");
  };

  const startConsent = async (ctx: Context, token: string) => {
    const lang = langOf(ctx);
    const t = LISTING_TEXTS[lang];
    const l = dbAvailable() ? await getListingByToken(token) : null;
    if (!l || l.moderation !== "awaiting_consent") {
      await ctx.reply(t.linkStale);
      return;
    }
    if (l.owner_tg_id === ctx.from!.id) {
      await ctx.reply(t.linkForModel);
      return;
    }
    const prof = await getProfileById(l.id);
    const partner = l.owner_tg_id ? await getPartner(Number(l.owner_tg_id)) : null;
    await ctx.reply(
      [
        t.consentHead,
        t.consentAsk(partner?.title ? esc(partner.title) : "", BRAND.name),
        "",
        prof
          ? `<b>${esc(prof.name)}</b>, ${prof.age} · ${esc(cityIn(prof.city_slug, lang))}\n<i>${esc(prof.short_intro)}</i>`
          : "",
        "",
        RULES[lang],
        "",
        `<b>${CONSENT[lang]}</b>`,
      ].join("\n"),
      {
        parse_mode: "HTML",
        reply_markup: new InlineKeyboard()
          .text(t.agreeBtn, `ls:agree:${l.id}`)
          .row()
          .text(t.refuseBtn, `ls:refuse:${l.id}`),
      },
    );
  };

  const startReport = async (ctx: Context, id: string) => {
    const lang = langOf(ctx);
    const prof = dbAvailable() ? await getProfileById(id) : null;
    if (!prof) {
      await ctx.reply(LISTING_TEXTS[lang].notFound);
      return;
    }
    await ctx.reply(LISTING_TEXTS[lang].reportAsk(esc(prof.name)), {
      parse_mode: "HTML",
      reply_markup: reportKb(id, lang),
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
    if (!dbAvailable()) return ctx.reply(textsOf(ctx).serviceDown);
    await sendMyListings(ctx, opts.webAppUrl);
  });

  bot.command("cancel", async (ctx, next) => {
    if (!ctx.from || !wizards.has(ctx.from.id)) return next();
    wizards.delete(ctx.from.id);
    await ctx.reply(textsOf(ctx).canceled);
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
    await ctx.reply(textsOf(ctx).textOrPhoto);
  });

  bot.callbackQuery(
    /^ls:(kind|terms|city|skip|keep|photos|ctme|vis|submit|restart|cancel)(?::(.+))?$/,
    async (ctx) => {
      const [, action, arg] = ctx.match as RegExpMatchArray;
      const uid = ctx.from.id;
      const w = wizards.get(uid);
      const t = textsOf(ctx);
      await ctx.answerCallbackQuery();
      if (action === "cancel") {
        wizards.delete(uid);
        await ctx.editMessageReplyMarkup().catch(() => {});
        return ctx.reply(t.canceled);
      }
      if (!w) return ctx.reply(t.formStale);
      if (action === "kind" && w.step === "kind" && (arg === "model" || arg === "agency")) {
        w.kind = arg;
        if (arg === "model" && (await countOwnListings(uid)) >= 1) {
          wizards.delete(uid);
          return ctx.reply(t.alreadyHave);
        }
        if (arg === "agency" && (await countOwnListings(uid)) >= AGENCY_LIMIT) {
          wizards.delete(uid);
          return ctx.reply(t.agencyLimit);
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
        if (!w.photos.length) return ctx.reply(t.needPhoto);
        w.keepPhotos = false;
        if (w.photoTimer) clearTimeout(w.photoTimer);
        w.photoTimer = null;
        await ctx.editMessageReplyMarkup().catch(() => {});
        return ask(ctx, w, "contacts");
      }
      if (action === "ctme" && w.step === "contacts") {
        const own = ctx.from.username ? normalizeTelegram(ctx.from.username) : null;
        if (!own) return ctx.reply(t.noUsername);
        w.contacts = { ...EMPTY_CONTACTS, telegram: own };
        await ctx.editMessageReplyMarkup().catch(() => {});
        await ctx.reply(t.savedTg(own));
        return ask(ctx, w, "contacts_vis");
      }
      if (action === "vis" && w.step === "contacts_vis" && isVisibility(arg)) {
        w.visibility = arg;
        await ctx.editMessageReplyMarkup().catch(() => {});
        if (w.contactsOnly) return finishContacts(ctx, w);
        if (w.kind === "model" && !w.editId) await ctx.reply(CONSENT[langOf(ctx)]);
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
          await ctx.reply(t.saveFailed);
        }
      }
    },
  );

  // No Stars at hand: the partner asks a manager to arrange payment.
  bot.callbackQuery(/^ls:mgr:(place|vip|top):([0-9a-f-]{36})$/, async (ctx) => {
    const [, kind, id] = ctx.match as RegExpMatchArray;
    const l = await getListing(id);
    if (!l || l.owner_tg_id !== ctx.from.id || l.moderation !== "approved") {
      return ctx.answerCallbackQuery({ text: textsOf(ctx).notPayable });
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
      text: textsOf(ctx).mgrAsked,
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
    if (!w) return ctx.reply(textsOf(ctx).formStale);
    await ask(ctx, w, w.step);
  });

  // Contacts only (no re-moderation: they are never published in the text).
  bot.callbackQuery(/^ls:ct:([0-9a-f-]{36})$/, async (ctx) => {
    const id = (ctx.match as RegExpMatchArray)[1];
    const l = await getListing(id);
    const uid = ctx.from.id;
    await ctx.answerCallbackQuery();
    if (!l || (l.owner_tg_id !== uid && l.model_tg_id !== uid)) {
      return ctx.reply(textsOf(ctx).notFoundList);
    }
    const w: Wizard = { ...fresh(), kind: partnerKind(l.owner_kind) ?? "model", contactsOnly: id };
    const saved = await getContacts(id);
    if (saved) {
      const { visibility, ...c } = saved;
      w.contacts = c;
      w.visibility = visibility;
    }
    wizards.set(uid, w);
    await ctx.reply(textsOf(ctx).contactsOf(esc(l.name)), { parse_mode: "HTML" });
    await ask(ctx, w, "contacts");
  });

  bot.callbackQuery(/^ls:chat:([0-9a-f-]{36})$/, async (ctx) => {
    const id = (ctx.match as RegExpMatchArray)[1];
    const l = await getListing(id);
    const t = textsOf(ctx);
    if (!l || l.owner_tg_id !== ctx.from.id) {
      return ctx.answerCallbackQuery({ text: t.notFound });
    }
    const on = l.chat_enabled === false;
    await setChatEnabled(id, on);
    await ctx.answerCallbackQuery({
      text: on ? t.chatEnabled : t.chatDisabled,
      show_alert: true,
    });
    await ctx
      .editMessageReplyMarkup({
        reply_markup: await listingKb({ ...l, chat_enabled: on }, ctx.from.id, langOf(ctx)),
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
    const t = textsOf(ctx);
    if (!l || l.moderation !== "awaiting_consent" || l.owner_tg_id === ctx.from.id) {
      return ctx.reply(t.linkStale);
    }
    if (action === "refuse") {
      // Without consent nothing of hers stays with us.
      await retractOrAlert(id, "deleted");
      await deletePhotoFiles(await deleteProfile(id));
      await ctx.reply(t.refused);
      if (l.owner_tg_id) {
        await sendToGuest(
          ctx.api,
          Number(l.owner_tg_id),
          LISTING_TEXTS[await partnerLang(Number(l.owner_tg_id))].modelRefused(l.name),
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
      return ctx.reply(textsOf(ctx).docStaleShort);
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
    const t = textsOf(ctx);
    if (!l || (l.owner_tg_id !== uid && l.model_tg_id !== uid)) {
      return ctx.answerCallbackQuery({ text: t.notFound });
    }
    await ctx.answerCallbackQuery();
    await ctx.editMessageReplyMarkup().catch(() => {});
    if (action === "hide") {
      await patchListing(id, { status: "draft", moderation: "withdrawn" });
      await ctx.reply(t.hiddenDone);
    } else {
      await retractOrAlert(id, "deleted");
      await deletePhotoFiles(await deleteProfile(id));
      await ctx.reply(t.deletedDone);
    }
    const other = [l.owner_tg_id, l.model_tg_id].filter((x) => x && x !== uid);
    for (const o of new Set(other)) {
      const ot = LISTING_TEXTS[await partnerLang(Number(o))];
      await sendToGuest(
        ctx.api,
        Number(o),
        action === "hide" ? ot.otherHidden(l.name) : ot.otherDeleted(l.name),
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
    const lang = langOf(ctx);
    const t = LISTING_TEXTS[lang];
    if (!product || !l || l.owner_tg_id !== ctx.from.id) {
      return ctx.answerCallbackQuery({ text: t.notFound });
    }
    if (l.moderation !== "approved") {
      return ctx.answerCallbackQuery({ text: t.notApproved, show_alert: true });
    }
    if (product.kind === "top" && l.status !== "published") {
      return ctx.answerCallbackQuery({ text: t.payPlaceFirst, show_alert: true });
    }
    await ctx.answerCallbackQuery();
    const stars = (await listingPrices())[product.id];
    // The Russian product title is the invoice's label in the admin's history.
    const title =
      lang === "ru" ? product.title : PRODUCT_NAMES[lang][product.id].replace(/^🔒 /, "");
    await ctx.replyWithInvoice(
      `${title}: ${l.name}`.slice(0, 32),
      lang === "ru" ? LISTING_DESCRIPTION : LISTING_INVOICE_DESCRIPTION[lang](BRAND.name),
      encodeListingPayload(product, id, ctx.from.id, stars),
      "XTR",
      [{ label: title, amount: stars }],
    );
  });

  // Payments for listings; every other invoice goes on to the club handlers.
  bot.on("pre_checkout_query", async (ctx, next) => {
    const q = ctx.preCheckoutQuery;
    if (!isListingPayload(q.invoice_payload)) return next();
    const payload = parseListingPayload(q.invoice_payload);
    const t = LISTING_TEXTS[guestLocale(q.from.language_code)];
    let error: string | null = null;
    if (!payload) error = t.invoiceStale;
    else if (!dbAvailable()) error = t.payDown;
    else if (q.currency !== "XTR" || q.total_amount !== payload.stars) error = t.wrongAmount;
    else if (payload.userId !== q.from.id) error = t.otherAccount;
    else if ((await listingPrices())[payload.product.id] !== payload.stars) {
      error = t.priceChanged;
    } else {
      const l = await getListing(payload.profileId);
      if (
        !l ||
        l.owner_tg_id !== q.from.id ||
        l.moderation !== "approved" ||
        l.moderation_note === "reported"
      ) {
        error = t.notPayable;
      } else if (payload.product.kind === "top" && l.status !== "published") {
        error = t.payPlaceFirstShort;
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
    const lang = langOf(ctx);
    const t = LISTING_TEXTS[lang];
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
        await ctx.reply(t.paidNotApplied);
        return;
      }
      // Posted to the info channel once, the first time it goes live.
      // A closed-catalogue profile is never in the public channel: an earlier
      // post is taken down when it moves there.
      if (isPlace && l?.private) void retractOrAlert(payload.profileId, "closed");
      else if (isPlace) void announceProfile(payload.profileId);
      await ctx.reply(
        isPlace
          ? t.paidPlace(esc(l?.name ?? ""), !!l?.private, fmt(until))
          : t.paidTop(esc(l?.name ?? ""), fmt(until)),
        {
          parse_mode: "HTML",
          reply_markup:
            isPlace && l
              ? await buyKb(l.id, "top", lang)
              : opts.webAppUrl
                ? new InlineKeyboard().webApp(
                    t.openProfileBtn,
                    `${opts.webAppUrl}/profiles/${payload.profileId}`,
                  )
                : undefined,
        },
      );
      if (isPlace) await ctx.reply(t.upsellTop);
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
      await ctx.reply(t.paidNotSaved);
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
    const t = textsOf(ctx);
    await ctx.answerCallbackQuery();
    await ctx.editMessageReplyMarkup().catch(() => {});
    const prof = await getProfileById(id);
    if (!prof) return ctx.reply(t.reportGone);
    if ((await reportsByUserSince(ctx.from.id, 24)) >= 5) {
      return ctx.reply(t.tooManyReports);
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
        ? t.reportDuplicate
        : autoHidden
          ? t.reportAutoHidden
          : urgent
            ? t.reportUrgent
            : t.reportThanks,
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
        const lang = await partnerLang(Number(l.owner_tg_id));
        await sendToGuest(
          bot.api,
          Number(l.owner_tg_id),
          LISTING_TEXTS[lang].expired(esc(l.name)),
          {
            parse_mode: "HTML",
            reply_markup: new InlineKeyboard().text(
              `${PRODUCT_NAMES[lang][p.id]} · ${prices[p.id]} ⭐`,
              `ls:buy:${p.id}:${l.id}`,
            ),
          },
        ).catch(() => {});
      }
      const { place, top, unpaid } = await listingsToRemind();
      for (const l of unpaid) {
        const lang = await partnerLang(Number(l.owner_tg_id));
        await botSend(
          Number(l.owner_tg_id),
          LISTING_TEXTS[lang].unpaid(esc(l.name)),
          await buyKeyboard(l.id, "place", lang),
        );
      }
      for (const l of place) {
        const lang = await partnerLang(Number(l.owner_tg_id));
        const reach = reachLine(await profileReach(l.id), 30, lang);
        await botSend(
          Number(l.owner_tg_id),
          LISTING_TEXTS[lang].placeEnds(esc(l.name), fmt(l.listed_until), reach),
          await buyKeyboard(l.id, "place", lang),
        );
      }
      for (const l of top) {
        const lang = await partnerLang(Number(l.owner_tg_id));
        await botSend(
          Number(l.owner_tg_id),
          LISTING_TEXTS[lang].topEnds(esc(l.name), fmt(l.top_until)),
          await buyKeyboard(l.id, "top", lang),
        );
      }
      const now = Date.now();
      for (const [id, w] of wizards) {
        if (now - w.touched > WIZARD_TTL_MS) {
          wizards.delete(id);
        } else if (!w.nudged && now - w.touched > NUDGE_AFTER_MS && w.step !== "kind") {
          // One gentle reminder for a form left halfway.
          w.nudged = true;
          const t = LISTING_TEXTS[await partnerLang(id)];
          await botSend(id, w.step === "age_doc" ? t.nudgeDoc : t.nudgeForm, {
            inline_keyboard: [[{ text: t.resumeBtn, callback_data: "ls:resume" }]],
          });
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
