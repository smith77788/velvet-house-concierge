// One-tap ways to answer a request in the admin panel: the manager should reach
// the client in a single tap, while the client is still waiting.

export type LeadContactInput = {
  method: string;
  contact: string;
  tg_username?: string | null;
};

export type ContactLink = {
  kind: "telegram" | "whatsapp" | "phone" | "email";
  label: string;
  href: string;
};

const digits = (s: string) => s.replace(/\D/g, "");

/** Links that open a chat or a call with the client, best first, no duplicates. */
export function leadContactLinks(l: LeadContactInput): ContactLink[] {
  const out: ContactLink[] = [];
  const add = (link: ContactLink) => {
    if (!out.some((x) => x.href === link.href)) out.push(link);
  };
  const raw = (l.contact ?? "").trim();
  const handle = /^@?([a-z][a-z0-9_]{4,31})$/i.exec(raw)?.[1];
  const tme = /(?:https?:\/\/)?t\.me\/([a-z][a-z0-9_]{4,31})/i.exec(raw)?.[1];
  const phone = digits(raw).length >= 10 && /^[+\d\s()-]+$/.test(raw) ? digits(raw) : "";
  const email = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(raw) ? raw : "";

  if (l.tg_username)
    add({ kind: "telegram", label: "Telegram", href: `https://t.me/${l.tg_username}` });
  if (handle || tme)
    add({ kind: "telegram", label: "Telegram", href: `https://t.me/${handle ?? tme}` });
  if (phone) {
    if (l.method === "whatsapp")
      add({ kind: "whatsapp", label: "WhatsApp", href: `https://wa.me/${phone}` });
    if (l.method === "telegram")
      add({ kind: "telegram", label: "Telegram", href: `https://t.me/+${phone}` });
    add({ kind: "phone", label: "Позвонить", href: `tel:+${phone}` });
    if (l.method !== "whatsapp")
      add({ kind: "whatsapp", label: "WhatsApp", href: `https://wa.me/${phone}` });
  }
  if (email) add({ kind: "email", label: "Письмо", href: `mailto:${email}` });
  return out;
}

/** "5 мин", "2 ч 10 мин", "3 дн" since the request came in. */
export function waitingFor(createdAt: string | Date, now = Date.now()): string {
  const min = Math.max(0, Math.floor((now - new Date(createdAt).getTime()) / 60_000));
  if (min < 1) return "только что";
  if (min < 60) return `${min} мин`;
  const h = Math.floor(min / 60);
  if (h < 24) return min % 60 ? `${h} ч ${min % 60} мин` : `${h} ч`;
  return `${Math.floor(h / 24)} дн`;
}

/** A new request unanswered this long is shown as urgent. */
export const URGENT_AFTER_MIN = 15;

export const isUrgent = (createdAt: string | Date, now = Date.now()) =>
  now - new Date(createdAt).getTime() > URGENT_AFTER_MIN * 60_000;
