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

export type FirstReplyInput = {
  name?: string | null;
  profile_name?: string | null;
  city?: string | null;
  date?: string | null;
  locale?: string | null;
};

/**
 * A ready first message to the client: polite, discreet, no prices. The
 * manager copies it (or WhatsApp opens with it) and sends it in seconds.
 */
export function firstReply(l: FirstReplyInput, brand: string, cityLabel?: string | null): string {
  const name = l.name?.trim();
  const where = [cityLabel || l.city, l.date].filter(Boolean).join(", ");
  if (l.locale === "en" || l.locale === "ar") {
    return [
      `Hello${name ? `, ${name}` : ""}! This is ${brand}.`,
      `We have received your request${l.profile_name ? ` for ${l.profile_name}` : ""}${where ? ` (${where})` : ""}.`,
      "I will confirm the details and come back to you shortly. Everything stays strictly confidential.",
    ].join(" ");
  }
  return [
    `Здравствуйте${name ? `, ${name}` : ""}! Это ${brand}.`,
    `Получили вашу заявку${l.profile_name ? ` по анкете «${l.profile_name}»` : ""}${where ? ` (${where})` : ""}.`,
    "Уточню детали и вернусь к вам в ближайшее время. Всё строго конфиденциально.",
  ].join(" ");
}

/** WhatsApp opens with the first message already typed in. */
export const withWhatsAppText = (href: string, text: string): string =>
  href.startsWith("https://wa.me/") ? `${href}?text=${encodeURIComponent(text)}` : href;

/** Why a request fell through: the owner sees where requests leak. */
export const LOSS_REASONS = [
  { value: "busy", label: "Анкета была занята" },
  { value: "price", label: "Не устроил бюджет" },
  { value: "silent", label: "Клиент пропал" },
  { value: "slow", label: "Долго отвечали" },
  { value: "cancelled", label: "Гость отменил сам" },
  { value: "other", label: "Другое" },
] as const;
export type LossReason = (typeof LOSS_REASONS)[number]["value"];
export const LOSS_REASON_VALUES = LOSS_REASONS.map((r) => r.value) as [LossReason, ...LossReason[]];

/** Fell-through requests of the last `days` days by reason, most frequent first. */
export function lossBreakdown(
  leads: {
    status: string;
    outcome?: string | null;
    loss_reason?: string | null;
    created_at: string | Date;
  }[],
  days = 30,
  now = Date.now(),
): { total: number; unmarked: number; reasons: { value: LossReason; label: string; n: number }[] } {
  const since = now - days * 86_400_000;
  const lost = leads.filter(
    (l) =>
      l.status === "closed" && l.outcome === "lost" && new Date(l.created_at).getTime() >= since,
  );
  const reasons = LOSS_REASONS.map((r) => ({
    value: r.value,
    label: r.label,
    n: lost.filter((l) => l.loss_reason === r.value).length,
  }))
    .filter((r) => r.n > 0)
    .sort((a, b) => b.n - a.n);
  return {
    total: lost.length,
    unmarked: lost.filter((l) => !l.loss_reason).length,
    reasons,
  };
}
