import { normalizePhone, normalizeTelegram } from "./contacts";

export const TRUSTED_MANAGERS_KEY = "trusted_manager_contacts";
export const TRUSTED_MANAGERS_MAX = 50;
export type TrustedContact = { kind: "telegram" | "phone" | "email"; value: string };

/** Explicit owner-approved contacts only; never import staff or profile contacts. */
export function trustedContact(raw: string): TrustedContact | null {
  const s = raw.trim();
  if (!s || s.length > 200) return null;
  if (/^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-z0-9-]+(?:\.[a-z0-9-]+)+$/i.test(s))
    return { kind: "email", value: s.toLowerCase() };
  const phone = normalizePhone(s);
  if (phone) return { kind: "phone", value: phone };
  const telegram = normalizeTelegram(s);
  return telegram ? { kind: "telegram", value: telegram.toLowerCase() } : null;
}

/** Invalid lists fail as a whole, including when old data is read for verification. */
export function parseTrustedManagers(raw: string): TrustedContact[] {
  const parts = raw
    .split(/[\n,;]+/)
    .map((s) => s.trim())
    .filter(Boolean);
  if (parts.length > TRUSTED_MANAGERS_MAX)
    throw new Error(`Можно добавить до ${TRUSTED_MANAGERS_MAX} доверенных контактов.`);
  const contacts = new Map<string, TrustedContact>();
  for (const [i, part] of parts.entries()) {
    const contact = trustedContact(part);
    if (!contact)
      throw new Error(
        `Контакт ${i + 1}: укажите @username, ссылку t.me, телефон с кодом страны или email.`,
      );
    contacts.set(`${contact.kind}:${contact.value}`, contact);
  }
  return [...contacts.values()];
}

export function normalizeTrustedManagers(raw: string): string {
  return parseTrustedManagers(raw)
    .map((c) => (c.kind === "telegram" ? `@${c.value}` : c.value))
    .join("\n");
}
