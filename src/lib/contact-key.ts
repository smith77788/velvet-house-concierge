// One comparable form of a guest contact, shared by the risk check
// (src/server/lead-risk.ts) and the blind index of sealed contacts
// (src/server/lead-contact-seal.ts). Pure: no database here.

export type ContactKey = { kind: "phone" | "tg" | "email"; value: string };

const TG_USERNAME = /^[a-z][a-z0-9_]{4,31}$/;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/**
 * One comparable form of a contact: the last 10 digits of a phone, a lowercase
 * @username without the link, or a lowercase e-mail. Null when the text is
 * none of these (a name, "call me", too few digits).
 */
export function contactKey(
  method: string | null | undefined,
  contact: string | null | undefined,
): ContactKey | null {
  const raw = (contact ?? "").trim().toLowerCase();
  if (!raw) return null;
  if (EMAIL.test(raw)) return { kind: "email", value: raw };
  if (method === "telegram" || /^@|t\.me\/|telegram\.me\//.test(raw)) {
    const name = raw
      .replace(/^https?:\/\//, "")
      .replace(/^(?:t\.me|telegram\.me)\//, "")
      .replace(/^@/, "");
    if (TG_USERNAME.test(name)) return { kind: "tg", value: name };
  }
  const digits = raw.replace(/\D/g, "");
  if (digits.length >= 10 && digits.length <= 15)
    return { kind: "phone", value: digits.slice(-10) };
  return null;
}

export const sameContact = (a: ContactKey | null, b: ContactKey | null) =>
  !!a && !!b && a.kind === b.kind && a.value === b.value;
