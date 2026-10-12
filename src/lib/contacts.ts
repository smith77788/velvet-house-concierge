// Private contacts of a profile (Telegram, phone, WhatsApp, other). They are
// never part of the public profile text: models and agencies give them when
// they submit a profile, admins add them for the agency's own profiles, and
// who may see them is chosen per profile (see ContactVisibility).
//
// Pure helpers only: shared by the bot, the server and the admin forms.

export type ProfileContacts = {
  telegram: string;
  phone: string;
  whatsapp: string;
  other: string;
};

/**
 * Who sees the contacts besides the agency's admins:
 *  - "chat": nobody automatically; the model shares them herself in the
 *    anonymous chat with a client by pressing a button (default);
 *  - "club": members of the paid closed club see them on the profile page;
 *  - "agency": only the agency; clients always go through the concierge.
 */
export type ContactVisibility = "chat" | "club" | "agency";

export const CONTACT_VISIBILITY: readonly ContactVisibility[] = ["chat", "club", "agency"];

export const VISIBILITY_LABEL: Record<ContactVisibility, string> = {
  chat: "Только по моему решению в чате",
  club: "Участникам закрытого клуба",
  agency: "Только агентству",
};

export const VISIBILITY_HINT: Record<ContactVisibility, string> = {
  chat: "Клиент видит контакты, только если модель сама отправит их в анонимном чате.",
  club: "Участники платного закрытого клуба видят контакты на странице анкеты.",
  agency: "Контакты видит только агентство. Клиенты общаются через чат и консьержа.",
};

export const EMPTY_CONTACTS: ProfileContacts = { telegram: "", phone: "", whatsapp: "", other: "" };

export const OTHER_MAX = 120;

const TG_HINT = "имя пользователя Telegram: 5–32 латинских символа, например @alina_m";
const PHONE_HINT = "номер с кодом страны, 10–15 цифр, например +7 999 123-45-67";

/** "@Alina_x", "t.me/alina_x", "https://t.me/alina_x" → "alina_x" (no @), or null. */
export function normalizeTelegram(raw: string): string | null {
  const s = raw
    .trim()
    .replace(/^https?:\/\//i, "")
    .replace(/^(?:www\.)?(?:t\.me|telegram\.me)\//i, "")
    .replace(/^@/, "")
    .replace(/\/+$/, "");
  // Telegram usernames: 5–32 chars, latin letters, digits and underscores,
  // starting with a letter.
  return /^[a-z][a-z0-9_]{4,31}$/i.test(s) ? s : null;
}

/** Any common phone notation → "+79991234567", or null. 8XXXXXXXXXX (Russia) becomes +7. */
export function normalizePhone(raw: string): string | null {
  const s = raw
    .trim()
    .replace(/^(?:https?:\/\/)?(?:wa\.me|api\.whatsapp\.com\/send\?phone=)\/?/i, "");
  if (!/^\+?[\d\s().-]+$/.test(s)) return null;
  let digits = s.replace(/\D/g, "");
  if (!s.startsWith("+") && digits.length === 11 && digits.startsWith("8")) {
    digits = "7" + digits.slice(1);
  }
  if (digits.length < 10 || digits.length > 15 || digits.startsWith("0")) return null;
  return "+" + digits;
}

export type ContactsCheck = { contacts: ProfileContacts; errors: string[] };

/** Validate and normalise contacts entered field by field (admin form, web). */
export function checkContacts(input: Partial<ProfileContacts>): ContactsCheck {
  const errors: string[] = [];
  const out: ProfileContacts = { ...EMPTY_CONTACTS };
  const tg = (input.telegram ?? "").trim();
  if (tg) {
    const v = normalizeTelegram(tg);
    if (v) out.telegram = v;
    else errors.push(`Telegram: ${TG_HINT}`);
  }
  const phone = (input.phone ?? "").trim();
  if (phone) {
    const v = normalizePhone(phone);
    if (v) out.phone = v;
    else errors.push(`Телефон: ${PHONE_HINT}`);
  }
  const wa = (input.whatsapp ?? "").trim();
  if (wa) {
    const v = normalizePhone(wa);
    if (v) out.whatsapp = v;
    else errors.push(`WhatsApp: ${PHONE_HINT}`);
  }
  const other = (input.other ?? "").trim().replace(/\s+/g, " ");
  if (other.length > OTHER_MAX) errors.push(`Другое: не длиннее ${OTHER_MAX} символов`);
  else out.other = other;
  return { contacts: out, errors };
}

export function hasContacts(c: ProfileContacts | null | undefined): boolean {
  return !!c && !!(c.telegram || c.phone || c.whatsapp || c.other);
}

/**
 * Parse contacts typed as one free message in the bot, one per line or
 * separated by commas: "@alina_m, +7 999 123-45-67, WhatsApp +971501234567".
 * A phone marked with "whatsapp"/"wa"/"ватсап" goes to WhatsApp; anything
 * unrecognised is kept as "other" (an error if it is too long).
 */
export function parseContactsText(text: string): ContactsCheck {
  const parts = text
    .split(/[\n,;]+/)
    .map((x) => x.trim())
    .filter(Boolean);
  const out: Partial<ProfileContacts> = {};
  const other: string[] = [];
  const errors: string[] = [];
  for (const raw of parts) {
    const waMarked = /(whats\s?app|ватсап|вотсап|вацап|^wa[\s:]|wa\.me)/i.test(raw);
    const tgMarked = /(telegram|телеграм|^tg[\s:]|t\.me\/|^@)/i.test(raw);
    const value = raw
      .replace(
        /^(whats\s?app|ватсап|вотсап|вацап|wa|telegram|телеграм|tg|телефон|тел\.?|phone)\s*:?\s*/i,
        "",
      )
      .trim();
    const phone = normalizePhone(value);
    const tg = normalizeTelegram(value);
    if (waMarked && phone && !out.whatsapp) out.whatsapp = phone;
    else if (tgMarked && tg && !out.telegram) out.telegram = tg;
    else if (phone && !out.phone) out.phone = phone;
    else if (phone && !out.whatsapp) out.whatsapp = phone;
    else if (tg && !out.telegram && /^@|t\.me\//i.test(raw)) out.telegram = tg;
    // Something that was meant as a handle or a number but is not a valid one
    // is an error, not "other": a typo must not be saved as a contact.
    else if (tgMarked && !tg) errors.push(`«${raw}»: ${TG_HINT}`);
    else if (/^\+?[\d\s().-]{5,}$/.test(value) || (waMarked && !phone))
      errors.push(`«${raw}»: ${PHONE_HINT}`);
    else other.push(raw);
  }
  out.other = other.join(", ");
  const r = checkContacts(out);
  return { contacts: r.contacts, errors: [...errors, ...r.errors] };
}

/** Human-readable lines ("Telegram: @alina_m"); empty fields skipped. */
export function contactLines(c: ProfileContacts): string[] {
  const lines: string[] = [];
  if (c.telegram) lines.push(`Telegram: @${c.telegram}`);
  if (c.phone) lines.push(`Телефон: ${c.phone}`);
  if (c.whatsapp) lines.push(`WhatsApp: ${c.whatsapp}`);
  if (c.other) lines.push(`Другое: ${c.other}`);
  return lines;
}

/** Links a client can open directly (t.me, tel:, wa.me). */
export function contactLinks(
  c: ProfileContacts,
): { kind: keyof ProfileContacts; label: string; href: string | null }[] {
  const out: { kind: keyof ProfileContacts; label: string; href: string | null }[] = [];
  if (c.telegram)
    out.push({ kind: "telegram", label: `@${c.telegram}`, href: `https://t.me/${c.telegram}` });
  if (c.phone) out.push({ kind: "phone", label: c.phone, href: `tel:${c.phone}` });
  if (c.whatsapp)
    out.push({ kind: "whatsapp", label: c.whatsapp, href: `https://wa.me/${c.whatsapp.slice(1)}` });
  if (c.other) out.push({ kind: "other", label: c.other, href: null });
  return out;
}

export function isVisibility(v: unknown): v is ContactVisibility {
  return typeof v === "string" && (CONTACT_VISIBILITY as readonly string[]).includes(v);
}
