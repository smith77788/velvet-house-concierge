// Guest contact normalisation for the request form. A manager has to reach the
// guest in one tap, so the contact is checked against the chosen channel and
// stored in one canonical form: "@username" for Telegram, "+79991234567" for a
// phone / WhatsApp number, a plain address for e-mail.

export type ContactMethod = "telegram" | "whatsapp" | "phone" | "email";

const TG_USERNAME = /^[a-z][a-z0-9_]{4,31}$/i;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

/** "+7 (999) 123-45-67" → "+79991234567"; null when it is not a phone number. */
function normalizePhone(raw: string): string | null {
  if (!/^\+?[\d\s().-]+$/.test(raw)) return null;
  const digits = raw.replace(/\D/g, "");
  if (digits.length < 7 || digits.length > 15) return null;
  return raw.startsWith("+") ? `+${digits}` : digits;
}

/** "@name", "name", "t.me/name" or "https://t.me/name" → "@name". */
function normalizeTelegram(raw: string): string | null {
  const name = raw
    .replace(/^https?:\/\//i, "")
    .replace(/^(?:www\.)?(?:t\.me|telegram\.me)\//i, "")
    .replace(/^@/, "")
    .replace(/\/+$/, "");
  return TG_USERNAME.test(name) ? `@${name}` : null;
}

/**
 * Canonical contact for the channel, or null when the value cannot be used to
 * reach the guest there. Telegram also accepts a phone number (guests without
 * a @username are found by number).
 */
export function normalizeContact(method: string, value: string): string | null {
  const raw = value.trim();
  if (!raw) return null;
  switch (method) {
    case "email":
      return EMAIL.test(raw) ? raw : null;
    case "phone":
    case "whatsapp":
      return normalizePhone(raw);
    case "telegram":
      return normalizeTelegram(raw) ?? normalizePhone(raw);
    default:
      return raw.length >= 3 ? raw : null;
  }
}
