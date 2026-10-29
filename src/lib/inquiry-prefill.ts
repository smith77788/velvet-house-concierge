// Pre-filling the request form. Every field a guest has to type is a reason
// to give up, so the form starts with what we already know: the details from
// the guest's last request (kept only on their own device) or, inside
// Telegram, their name and @username. Nothing here is sent anywhere until the
// guest submits the form.

import { CITIES } from "./cities";

/** `city` is a city slug ("moscow"): the value of the form's city select. */
export type ContactPrefill = { name: string; city: string; method: string; contact: string };
/** `tgId` marks whose request it was: one phone can switch Telegram accounts. */
type SavedContact = ContactPrefill & { tgId?: number };

const KEY = "vh_contact";
const METHODS = ["telegram", "whatsapp", "phone", "email"];

/** A city slug, or its name in any language (older saved requests kept names). */
export function citySlugOf(v: string): string | undefined {
  const q = v.trim().toLowerCase();
  if (!q) return undefined;
  return CITIES.find((c) => [c.slug, c.ru, c.en, c.ar].some((x) => x.toLowerCase() === q))?.slug;
}

type TgUser = { id?: number; first_name?: string; last_name?: string; username?: string };

/** Best known details: last request first, then the Telegram profile. */
export function contactPrefill(saved: unknown, tgUser?: TgUser): Partial<ContactPrefill> {
  const out: Partial<ContactPrefill> = {};
  const s = saved && typeof saved === "object" ? (saved as Record<string, unknown>) : null;
  // Inside Telegram, a request saved by another account (or by an older version
  // that did not record the account) is not this guest's: their @username
  // would otherwise be sent, and stick to this guest's card, as their own.
  const foreign = !!tgUser?.id && s?.tgId !== tgUser.id;
  if (s && !foreign) {
    for (const k of ["name", "contact"] as const) {
      if (typeof s[k] === "string" && s[k].trim()) out[k] = s[k].trim().slice(0, 200);
    }
    const city = typeof s.city === "string" ? citySlugOf(s.city) : undefined;
    if (city) out.city = city;
    if (typeof s.method === "string" && METHODS.includes(s.method)) out.method = s.method;
  }
  if (tgUser) {
    const name = [tgUser.first_name, tgUser.last_name].filter(Boolean).join(" ").trim();
    if (!out.name && name) out.name = name.slice(0, 200);
    if (!out.contact && tgUser.username) {
      out.contact = `@${tgUser.username}`;
      out.method = "telegram";
    }
  }
  return out;
}

export function loadSavedContact(): unknown {
  try {
    const raw = localStorage.getItem(KEY);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

export function saveContact(c: SavedContact): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(c));
  } catch {
    /* private mode or storage full: just don't remember */
  }
}
