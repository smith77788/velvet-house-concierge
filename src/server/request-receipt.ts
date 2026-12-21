import type { InlineKeyboardMarkup } from "grammy/types";
import { cityName } from "@/lib/cities";
import { formatDay, isDayKey } from "@/lib/calendar";
import { clientText, escapeHtml, guestLocale } from "./inquiry";
import { conciergeStatus } from "@/lib/concierge-hours";
import { loadCrmSettings } from "./crm-plus";
import { webAppUrl } from "./webapp-url";

// The guest's receipt for a request or a «how much?» tap. It used to be one
// line: no word on which model it was about, «a manager will write to you
// personally» (from whose account? when?), and no button. A cautious guest was
// left guessing; now the receipt says what was sent, where and roughly when
// the answer comes, that they can simply write here meanwhile, and gives one
// tap to «My requests».

type Lang = "ru" | "en" | "ar";
export type ReceiptKind = "received" | "price_requested";

export type ReceiptLead = {
  profileName?: string | null;
  city?: string | null;
  date?: string | null;
  method?: string | null;
  locale?: string | null;
};

export type ReceiptTiming = {
  /** Outside the agency's working hours right now. */
  offHours: boolean;
  /** Local opening time ("10" or "10:30"), when known. */
  opensAt?: string | null;
  /** Usual first-answer time in minutes (the managers' answer-speed target). */
  slaMinutes?: number;
  /** The working hours are Moscow time (UTC+3). */
  moscow?: boolean;
};

const T = {
  ru: {
    about: "Ваш запрос",
    here: "Ответ придёт сюда, в этот чат. Переписку видит только ваш менеджер.",
    channel: "Менеджер свяжется с вами выбранным способом связи.",
    soon: (m: number) => `Обычно отвечаем в течение ${m} минут.`,
    night: (h: string | null, msk: boolean) =>
      h
        ? `Сейчас нерабочее время — ответим с ${h}${msk ? " по Москве" : ""}.`
        : "Сейчас нерабочее время — ответим в начале рабочего дня.",
    ask: "Пока ждёте, можно задать вопрос: просто напишите его сюда.",
    my: "✦ Мои заявки",
    more: "Смотреть другие анкеты",
  },
  en: {
    about: "Your request",
    here: "The reply will arrive here, in this chat. Only your manager sees the conversation.",
    channel: "A manager will contact you via the method you chose.",
    soon: (m: number) => `We usually reply within ${m} minutes.`,
    night: (h: string | null, msk: boolean) =>
      h
        ? `We are off duty right now — we'll reply from ${h}${msk ? " Moscow time" : ""}.`
        : "We are off duty right now — we'll reply at the start of the working day.",
    ask: "Meanwhile, you can ask anything: just write it here.",
    my: "✦ My requests",
    more: "View other profiles",
  },
  ar: {
    about: "طلبك",
    here: "سيصلك الرد هنا في هذه المحادثة. لا يرى المحادثة سوى مديرك.",
    channel: "سيتواصل معك المدير بالطريقة التي اخترتها.",
    soon: (m: number) => `نرد عادةً خلال ${m} دقيقة.`,
    night: (h: string | null, msk: boolean) =>
      h
        ? `نحن خارج ساعات العمل الآن — سنرد ابتداءً من الساعة ${h}${msk ? " بتوقيت موسكو" : ""}.`
        : "نحن خارج ساعات العمل الآن — سنرد في بداية يوم العمل.",
    ask: "في الأثناء، يمكنك طرح أي سؤال: اكتبه هنا فقط.",
    my: "✦ طلباتي",
    more: "عرض ملفات أخرى",
  },
} satisfies Record<Lang, unknown>;

/**
 * When the answer comes, in one line: the usual answer time, or the hour the
 * working day starts when the agency is closed. Null when nothing is known,
 * because a promise nobody can keep costs more trust than silence.
 */
export function answerTimingLine(lang: Lang, timing: ReceiptTiming): string | null {
  const t = T[lang];
  if (timing.offHours) {
    const opening = /^([01]?\d|2[0-3])(?::([0-5]\d))?$/.exec(timing.opensAt ?? "");
    const clock = opening ? `${opening[1].padStart(2, "0")}:${opening[2] ?? "00"}` : null;
    return t.night(clock, timing.moscow ?? false);
  }
  const m = timing.slaMinutes;
  return m && m > 0 && m <= 60 ? t.soon(m) : null;
}

/** "Anna · Moscow · 24 November" — only the parts the request has. */
export function receiptAbout(lead: ReceiptLead, lang: Lang): string {
  const city = lead.city?.trim();
  const date = lead.date?.trim();
  return [
    lead.profileName?.trim(),
    city && city !== "не указан" ? cityName(city, lang) : null,
    date && isDayKey(date) ? formatDay(date, lang) : null,
  ]
    .filter(Boolean)
    .join(" · ");
}

/** The receipt text and its buttons. Pure: timing is passed in. */
export function requestReceipt(
  kind: ReceiptKind,
  lead: ReceiptLead,
  timing: ReceiptTiming,
  appUrl = "",
  /** Extra lines after the status (e.g. the guide price), already HTML. */
  extra = "",
): { text: string; replyMarkup?: InlineKeyboardMarkup } {
  const lang = guestLocale(lead.locale);
  const t = T[lang];
  const about = receiptAbout(lead, lang);
  const viaBot = !lead.method || lead.method === "telegram";
  const when = answerTimingLine(lang, timing);
  const text = [
    clientText(kind, lang) + extra,
    about ? `\n<i>${t.about}: ${escapeHtml(about)}</i>` : null,
    "",
    [viaBot ? t.here : t.channel, when].filter(Boolean).join(" "),
    t.ask,
  ]
    .filter((x) => x !== null)
    .join("\n");
  const app = appUrl.startsWith("https://") ? appUrl : "";
  if (!app) return { text };
  const rows: InlineKeyboardMarkup["inline_keyboard"] = [
    [{ text: t.my, web_app: { url: `${app}/me` } }],
  ];
  if (kind === "price_requested")
    rows.push([{ text: t.more, web_app: { url: `${app}/profiles` } }]);
  return { text, replyMarkup: { inline_keyboard: rows } };
}

/** Timing from the CRM settings («Часы работы», answer-speed target). */
export async function receiptTiming(now = new Date()): Promise<ReceiptTiming> {
  const s = await loadCrmSettings();
  const status = conciergeStatus(s.hours, s.tzOffset, now);
  return {
    offHours: !status.open,
    opensAt: status.open ? null : status.opensAt,
    slaMinutes: s.slaMinutes,
    moscow: s.tzOffset === 3,
  };
}

/** The receipt with live timing and the app's address. */
export async function buildRequestReceipt(
  kind: ReceiptKind,
  lead: ReceiptLead,
  extra = "",
): Promise<{ text: string; replyMarkup?: InlineKeyboardMarkup }> {
  const timing = await receiptTiming().catch(() => ({ offHours: false }) as ReceiptTiming);
  return requestReceipt(kind, lead, timing, webAppUrl(), extra);
}
