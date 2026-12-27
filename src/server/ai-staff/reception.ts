import { dbAvailable, ensureSchema, sql } from "../db";
import { createHash } from "node:crypto";
import { formatAmount, priceGuideLabel, type PriceGuide } from "@/lib/price-guide";
import { FORBIDDEN } from "./content";
import { aiStaffAsk } from "./providers";
import { TONE_PROMPT, type AiStaffSettings } from "./settings";

// The reception: the AI employee talks with a guest who wrote to the bot, finds
// out what they want (city, date, time, how long, which profile or what kind of
// company), confirms the details, files the request into the CRM and, when the
// cashier role allows, sends the owner's payment details. Whether the money
// arrived is always confirmed by a person (src/bot/ai-reception.ts).
//
// The model returns a JSON with its reply and the fields it understood; the
// state machine, what counts as complete and every side effect live here in
// code, so a model can neither skip a step nor invent payment details.

export type Booking = {
  name: string;
  city: string;
  date: string;
  time: string;
  duration: string;
  profile: string;
  wishes: string;
};

export const BOOKING_FIELDS: (keyof Booking)[] = [
  "name",
  "city",
  "date",
  "time",
  "duration",
  "profile",
  "wishes",
];
/** Without these there is nothing for a manager to check. */
export const REQUIRED: (keyof Booking)[] = ["city", "date", "time"];

export const FIELD_LABEL: Record<keyof Booking, string> = {
  name: "Имя",
  city: "Город",
  date: "Дата",
  time: "Время",
  duration: "Длительность",
  profile: "Анкета",
  wishes: "Пожелания",
};

/**
 * collect → (request filed) → booked → (details sent) → await_payment → paid.
 * handoff: the guest asked for a person, or a manager stepped in; the AI is quiet.
 */
export type Stage = "collect" | "booked" | "await_payment" | "paid" | "handoff";

export type ReceptionState = {
  clientId: string;
  stage: Stage;
  booking: Booking;
  leadId: string | null;
  /** The reply waiting for a manager's tap (reception in «draft» mode). */
  pendingReply: string;
  /** The AI stays quiet until then (handoff). */
  pausedUntil: Date | null;
  /** Exact database revision of a persisted state (absent on a fresh state). */
  revision?: string;
  updatedAt?: Date;
};

export const emptyBooking = (): Booking => ({
  name: "",
  city: "",
  date: "",
  time: "",
  duration: "",
  profile: "",
  wishes: "",
});

const clip = (v: unknown, n: number) =>
  typeof v === "string" ? v.replace(/\s+/g, " ").trim().slice(0, n) : "";

/** New non-empty values win; the model may also correct an earlier one. */
export function mergeBooking(prev: Booking, next: unknown): Booking {
  const out = { ...prev };
  if (!next || typeof next !== "object") return out;
  for (const k of BOOKING_FIELDS) {
    const v = clip((next as Record<string, unknown>)[k], k === "wishes" ? 400 : 80);
    if (v && !/^(null|undefined|нет данных|-|—|unknown)$/i.test(v)) out[k] = v;
  }
  return out;
}

export const missingFields = (b: Booking) => REQUIRED.filter((k) => !b[k]);

export type Intent = "booking" | "question" | "human" | "other";

export type ReceptionAnswer = {
  reply: string;
  booking: Booking;
  intent: Intent;
  /** The guest confirmed the summary («да, всё верно»). */
  confirmed: boolean;
};

/** A reply a guest may see: short, no links, contacts or forbidden words. */
export function safeReply(text: string): string | null {
  const t = text.trim().slice(0, 900);
  if (t.length < 2) return null;
  if (FORBIDDEN.test(t)) return null;
  if (/https?:\/\/|t\.me\/|www\.|@[a-z0-9_]{4,}/i.test(t)) return null;
  // Card numbers, phones, wallets: payment details are only ever sent by code.
  if (/\d[\d\s-]{9,}\d/.test(t) || /\b(?:0x[0-9a-f]{20,}|T[1-9A-HJ-NP-Za-km-z]{30,})\b/.test(t))
    return null;
  return t;
}

export function parseReceptionAnswer(
  json: Record<string, unknown> | null,
  prev: Booking,
): ReceptionAnswer | null {
  if (!json) return null;
  const reply = safeReply(typeof json.reply === "string" ? json.reply : "");
  if (!reply) return null;
  const intents: Intent[] = ["booking", "question", "human", "other"];
  const intent = intents.includes(json.intent as Intent) ? (json.intent as Intent) : "other";
  return {
    reply,
    booking: mergeBooking(prev, json.booking),
    intent,
    confirmed: json.confirmed === true,
  };
}

// ── Guards against a model's mistakes ──

const MSK_MS = 3 * 3600_000;
const MONTHS = [
  "января",
  "февраля",
  "марта",
  "апреля",
  "мая",
  "июня",
  "июля",
  "августа",
  "сентября",
  "октября",
  "ноября",
  "декабря",
];
const WEEKDAYS = [
  "воскресенье",
  "понедельник",
  "вторник",
  "среда",
  "четверг",
  "пятница",
  "суббота",
];

/** «среда, 25 ноября 2026, 02:34» — Moscow time, for the model to resolve «завтра». */
export function moscowNowText(now = new Date()): string {
  const d = new Date(now.getTime() + MSK_MS);
  const hh = String(d.getUTCHours()).padStart(2, "0");
  const mm = String(d.getUTCMinutes()).padStart(2, "0");
  return `${WEEKDAYS[d.getUTCDay()]}, ${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}, ${hh}:${mm} МСК`;
}

/**
 * The calendar day a booking date names, Moscow time: «25.11», «25.11.2026»,
 * «25 ноября», «сегодня», «завтра», «послезавтра». Null when it cannot be told
 * (then nothing is checked: a person reads it).
 */
export function bookingDay(raw: string, now = new Date()): Date | null {
  const t = raw.toLowerCase();
  const today = new Date(now.getTime() + MSK_MS);
  const base = Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate());
  if (/послезавтра/.test(t)) return new Date(base + 2 * 86_400_000);
  if (/завтра|tomorrow/.test(t)) return new Date(base + 86_400_000);
  if (/сегодня|today|tonight/.test(t)) return new Date(base);
  let day: number | null = null;
  let month: number | null = null;
  let year: number | null = null;
  const num = t.match(/\b(\d{1,2})[./](\d{1,2})(?:[./](\d{2,4}))?\b/);
  if (num) {
    day = Number(num[1]);
    month = Number(num[2]) - 1;
    year = num[3] ? Number(num[3].length === 2 ? `20${num[3]}` : num[3]) : null;
  } else {
    const m = t.match(/\b(\d{1,2})\s+([а-я]+)/);
    const mi = m ? MONTHS.findIndex((x) => m[2].startsWith(x.slice(0, 3))) : -1;
    if (m && mi >= 0) {
      day = Number(m[1]);
      month = mi;
    }
  }
  if (day == null || month == null || month < 0 || month > 11 || day < 1 || day > 31) return null;
  let at = Date.UTC(year ?? today.getUTCFullYear(), month, day);
  // «5 января» said in December is next year.
  if (year == null && at < base - 31 * 86_400_000)
    at = Date.UTC(today.getUTCFullYear() + 1, month, day);
  return new Date(at);
}

/** Why a booking cannot be filed as it is; null when it can. */
export function bookingProblem(b: Booking, now = new Date()): string | null {
  const day = bookingDay(b.date, now);
  if (!day) return null;
  const today = new Date(now.getTime() + MSK_MS);
  const base = Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate());
  if (day.getTime() < base) return "дата уже прошла";
  if (day.getTime() > base + 366 * 86_400_000) return "дата больше чем через год";
  return null;
}

/** Amounts a reply names (\"30 000 ₽\", \"$500\", \"18000 руб\"), in whole units. */
export function amountsIn(text: string): number[] {
  const out: number[] = [];
  const re =
    /(?:([$€])\s?(\d[\d\s .,]*\d|\d))|(\d[\d\s .,]*\d|\d)\s?(?:₽|руб|р\.|rub|usd|\$|€|eur|aed|дирхам|thb|бат)/gi;
  for (const m of text.matchAll(re)) {
    const n = Number((m[2] ?? m[3] ?? "").replace(/[\s .,]/g, ""));
    if (Number.isFinite(n) && n > 0) out.push(n);
  }
  return out;
}

/**
 * A reply may name only prices we know: a profile's guide, a multiple of it
 * (several hours), the quote and its prepayment. Anything else is invented.
 */
export function pricesAreKnown(reply: string, cat: Catalogue, quote?: Quote | null): boolean {
  const named = amountsIn(reply);
  if (!named.length) return true;
  const known = new Set<number>();
  for (const p of cat) if (p.price) for (let k = 1; k <= 24; k++) known.add(p.price.from * k);
  if (quote) {
    known.add(quote.total);
    if (quote.deposit) known.add(quote.deposit);
  }
  return named.every((n) => known.has(n));
}

export function bookingSummary(b: Booking): string {
  return BOOKING_FIELDS.filter((k) => b[k])
    .map((k) => `${FIELD_LABEL[k]}: ${b[k]}`)
    .join("\n");
}

export type CatalogueEntry = { id?: string; name: string; city: string; price?: PriceGuide | null };
export type Catalogue = CatalogueEntry[];

// ── Prices: the agency's price guide on each profile (only the companion's time) ──

/** "2 часа" → 2, "3h" → 3, "полтора часа" → 1.5, "вечер" → null (not hours). */
export function parseHours(raw: string): number | null {
  const t = raw.toLowerCase().replace(",", ".");
  if (/полтора|1\.5/.test(t)) return 1.5;
  const m = t.match(/(\d+(?:\.\d+)?)\s*(?:ч|час|h|hour)/) ?? t.match(/^\s*(\d+(?:\.\d+)?)\s*$/);
  if (m) {
    const n = Number(m[1]);
    return n > 0 && n <= 72 ? n : null;
  }
  if (/^\s*(час|hour|an hour)\b/.test(t)) return 1;
  if (/сутки|24/.test(t)) return 24;
  return null;
}

/** The estimated price of a booking from a profile's guide; null when it cannot be told. */
export function estimatePrice(
  guide: PriceGuide | null | undefined,
  duration: string,
): number | null {
  if (!guide) return null;
  const h = parseHours(duration);
  switch (guide.unit) {
    case "hour":
      return h ? Math.round(guide.from * Math.max(1, h)) : null;
    case "2h":
      return guide.from * Math.max(1, Math.ceil((h ?? 2) / 2));
    case "evening":
      return h && h > 6 ? null : guide.from;
    case "day":
      return guide.from * Math.max(1, Math.ceil((h ?? 24) / 24));
  }
}

export function findProfile(cat: Catalogue, name: string): CatalogueEntry | null {
  const n = name.trim().toLowerCase();
  if (!n) return null;
  return (
    cat.find((p) => p.name.trim().toLowerCase() === n) ??
    cat.find((p) => n.includes(p.name.trim().toLowerCase()) && p.name.trim().length >= 3) ??
    null
  );
}

const roundMoney = (n: number) => {
  const step = n >= 10_000 ? 100 : 10;
  return Math.round(n / step) * step;
};

export type Quote = { total: number; deposit: number | null; guide: PriceGuide };

/** Total and prepayment for a booking; null when the price is unknown. */
export function quoteFor(cat: Catalogue, b: Booking, depositPercent: number): Quote | null {
  const p = findProfile(cat, b.profile);
  if (!p?.price) return null;
  const total = estimatePrice(p.price, b.duration);
  if (!total) return null;
  const deposit =
    depositPercent > 0 && depositPercent < 100 ? roundMoney((total * depositPercent) / 100) : null;
  return { total, deposit, guide: p.price };
}

/**
 * The cashier's message: the booking, the price and the owner's details.
 * {сумма} and {предоплата} in the owner's text are filled in.
 */
const escHtml = (t: string) => t.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

export type PaymentExtras = {
  /** The payment purpose the owner set: the guest must type it exactly. */
  purpose?: string;
  /** What the owner's QR code holds (a payment link or code), read from the picture. */
  qrText?: string;
  /** The bank requisites read from a bank QR, shown for copying by hand. */
  bank?: [string, string][];
};

/**
 * The cashier's message (Telegram HTML): the booking, the price and the
 * owner's details. The QR's content and the payment purpose are in <code>,
 * which copies with a tap; {сумма}, {предоплата} and {назначение} in the
 * owner's text are filled in.
 */
export function paymentMessage(
  b: Booking,
  quote: Quote | null,
  details: string,
  lang: "ru" | "en",
  extras: PaymentExtras = {},
): string {
  const money = (n: number) =>
    quote ? formatAmount({ from: n, currency: quote.guide.currency }, lang) : "";
  const what = escHtml([b.profile, b.date, b.time, b.duration].filter(Boolean).join(", "));
  const due = quote ? money(quote.deposit ?? quote.total) : "";
  const purpose = (extras.purpose ?? "").trim();
  const qr = (extras.qrText ?? "").trim();
  const en = lang === "en";
  const lines = [
    en ? `<b>Your booking:</b> ${what}.` : `<b>Ваша бронь:</b> ${what}.`,
    quote
      ? en
        ? `Price: <b>${money(quote.total)}</b>.`
        : `Стоимость: <b>${money(quote.total)}</b>.`
      : en
        ? "The manager will confirm the exact amount."
        : "Точную сумму подтвердит менеджер.",
    quote?.deposit
      ? en
        ? `Prepayment to confirm the booking: <b>${money(quote.deposit)}</b>.`
        : `Предоплата для подтверждения брони: <b>${money(quote.deposit)}</b>.`
      : "",
  ];
  const filled = escHtml(
    details
      .replaceAll("{сумма}", quote ? money(quote.total) : "—")
      .replaceAll("{предоплата}", due || "—")
      .replaceAll("{назначение}", purpose || "—"),
  );
  const bank = extras.bank ?? [];
  const copy = [
    bank.length
      ? (en
          ? "Scan the QR code in your bank app: the amount and the reference are already filled in. Or pay by the details:\n"
          : "Отсканируйте QR-код в приложении банка — сумма и назначение уже заполнены. Или оплатите по реквизитам:\n") +
        bank.map(([k, v]) => `${escHtml(k)}: <code>${escHtml(v)}</code>`).join("\n")
      : "",
    qr && !bank.length
      ? `${en ? "Payment link / code" : "Ссылка / код для оплаты"}:\n<code>${escHtml(qr)}</code>`
      : "",
    purpose
      ? `${en ? "Payment reference (enter exactly)" : "Назначение платежа (укажите точно так)"}:\n<code>${escHtml(purpose)}</code>`
      : "",
  ]
    .filter(Boolean)
    .join("\n\n");
  const tail = en
    ? "Tap the text above to copy it. After paying, send the receipt or a screenshot here."
    : "Нажмите на текст выше, чтобы скопировать. После оплаты пришлите сюда чек или скриншот.";
  return [lines.filter(Boolean).join("\n"), filled, copy, tail].filter(Boolean).join("\n\n");
}

export function buildReceptionPrompt(input: {
  settings: AiStaffSettings;
  brand: string;
  catalogue: Catalogue;
  state: ReceptionState;
  transcript: string;
  quote?: Quote | null;
  now?: Date;
}): { system: string; user: string } {
  const { settings: s, state } = input;
  const you = s.address === "vy" ? "на «вы»" : "на «ты»";
  const missing = missingFields(state.booking).map((k) => FIELD_LABEL[k].toLowerCase());
  const stageNote: Record<Stage, string> = {
    collect: missing.length
      ? `Сейчас выясни: ${missing.join(", ")}. Спрашивай по одному-два пункта за раз.`
      : "Все главные детали есть. Кратко перечисли их гостю и спроси, всё ли верно. Если гость подтверждает — confirmed: true.",
    booked:
      "Заявка уже передана. Отвечай на вопросы, скажи, что менеджер подтверждает детали. Новых данных не требуй.",
    await_payment:
      "Реквизиты для предоплаты гостю уже отправлены. Если спрашивает — после оплаты пусть пришлёт скриншот или чек сюда в чат, менеджер проверит и подтвердит бронь. Реквизиты сам не повторяй и не придумывай.",
    paid: "Оплата подтверждена, бронь в силе. Отвечай коротко и тепло, по деталям вечера — менеджер на связи.",
    handoff: "Диалог ведёт менеджер.",
  };
  const catalogue = input.catalogue.length
    ? input.catalogue
        .slice(0, 60)
        .map((p) => `${p.name} (${p.city}${p.price ? `, ${priceGuideLabel(p.price, "ru")}` : ""})`)
        .join(", ")
    : "каталог пуст";
  const system = [
    `Ты — ${s.name}, личный консьерж агентства «${input.brand}» в Telegram. Агентство организует сопровождение: ужины, светские мероприятия, поездки, деловые события. Только 18+.`,
    `Твоя задача — вежливо и быстро помочь гостю оформить заявку: город, дата, время, длительность, анкета (или пожелания, если выбрать предлагают нам), имя для обращения.`,
    `Стиль: ${TONE_PROMPT[s.tone]} Обращайся к гостю ${you}. Отвечай на языке гостя. 1–3 коротких предложения, без канцелярита${s.emoji ? ", максимум одно уместное эмодзи" : ", без эмодзи"}.`,
    "Жёсткие правила:",
    "— Никогда не обсуждай интимные или сексуальные услуги, не обещай их и не используй откровенных слов. Если гость спрашивает об этом — спокойно скажи, что агентство организует сопровождение и встречи, а все личные договорённости вне правил агентства не обсуждаются; верни разговор к деталям встречи.",
    "— Цены: называй стоимость времени спутницы только по каталогу ниже («от … за 2 часа»), можешь посчитать примерную сумму за нужную длительность. Если у анкеты цены нет — скажи, что сумму назовёт менеджер. Не торгуйся, не давай скидок и не придумывай цен. Оплачивается только время сопровождения — никаких «услуг».",
    "— Порядок: детали → подтверждение → система сама пришлёт гостю сумму, предоплату и реквизиты. Бронь подтверждается после предоплаты.",
    "— Не обещай, что девушка свободна: свободное время подтверждает менеджер.",
    "— Никогда не пиши реквизиты, номера карт, телефоны, ссылки и @ники — реквизиты гостю отправляет система отдельно.",
    "— Не выдумывай анкеты: называй только имена из каталога ниже.",
    '— Если гость хочет живого человека, жалуется или вопрос сложный — intent "human" и скажи, что передаёшь менеджеру.',
    s.rules ? `Правила владельца (важнее стиля):\n${s.rules}` : "",
    `Каталог (имя, город, цена): ${catalogue}`,
    input.quote
      ? `Расчёт по выбранной анкете: стоимость ${formatAmount({ from: input.quote.total, currency: input.quote.guide.currency }, "ru")}${input.quote.deposit ? `, предоплата ${formatAmount({ from: input.quote.deposit, currency: input.quote.guide.currency }, "ru")}` : ""}. Назови эту сумму, когда перечисляешь детали.`
      : "",
    `Этап: ${stageNote[state.stage]}`,
    'Ответь только JSON: {"reply": "текст гостю", "booking": {"name": "", "city": "", "date": "", "time": "", "duration": "", "profile": "", "wishes": ""}, "intent": "booking|question|human|other", "confirmed": false}.',
    `Сейчас: ${moscowNowText(input.now)}. «Сегодня», «завтра», дни недели считай от этой даты.`,
    "В booking — только то, что гость сказал сам; дату пиши как «25.11.2026», время как «21:00»; пустые поля оставь пустыми.",
  ]
    .filter(Boolean)
    .join("\n");
  const known = bookingSummary(state.booking);
  const problem = bookingProblem(state.booking, input.now);
  const unknownProfile =
    state.booking.profile &&
    input.catalogue.length &&
    !findProfile(input.catalogue, state.booking.profile);
  const user = [
    known ? `Уже известно:\n${known}` : "Пока ничего не известно.",
    problem ? `Внимание: ${problem} — вежливо уточни дату у гостя.` : "",
    unknownProfile
      ? `Внимание: анкеты «${state.booking.profile}» нет в каталоге — предложи похожие из каталога или спроси пожелания.`
      : "",
    `Переписка (последние сообщения):\n${input.transcript}`,
  ]
    .filter(Boolean)
    .join("\n\n");
  return { system, user };
}

// ── Decisions (pure) ──

export type Step = {
  state: ReceptionState;
  reply: string;
  /** File the request into the CRM now. */
  fileLead: boolean;
  /** Tell the managers the guest wants a person. */
  handoff: boolean;
};

const HANDOFF_PAUSE_MS = 12 * 3600_000;

export function decide(state: ReceptionState, a: ReceptionAnswer, now = new Date()): Step {
  const next: ReceptionState = { ...state, booking: a.booking };
  if (a.intent === "human") {
    return {
      state: { ...next, stage: "handoff", pausedUntil: new Date(now.getTime() + HANDOFF_PAUSE_MS) },
      reply: a.reply,
      fileLead: false,
      handoff: true,
    };
  }
  const ready =
    state.stage === "collect" &&
    a.confirmed &&
    missingFields(a.booking).length === 0 &&
    !bookingProblem(a.booking, now);
  if (ready)
    return { state: { ...next, stage: "booked" }, reply: a.reply, fileLead: true, handoff: false };
  return { state: next, reply: a.reply, fileLead: false, handoff: false };
}

/** The AI is quiet while a person handles the guest. */
export function aiMayAnswer(
  state: ReceptionState,
  lastManagerAnswerAt: Date | null,
  now = new Date(),
): boolean {
  if (state.pausedUntil && state.pausedUntil > now) return false;
  if (state.stage === "handoff" && !(state.pausedUntil && state.pausedUntil <= now)) return false;
  // A newer human intervention invalidates the saved AI proposal. Expiry of
  // the old three-hour timer may not revive a proposal the manager superseded.
  if (
    lastManagerAnswerAt &&
    (now.getTime() - lastManagerAnswerAt.getTime() < 3 * 3600_000 ||
      (state.updatedAt && lastManagerAnswerAt >= state.updatedAt))
  )
    return false;
  return true;
}

// ── Storage ──

let _ready: Promise<void> | null = null;
function ensureReception(): Promise<void> {
  _ready ??= (async () => {
    await ensureSchema();
    await sql()`
      CREATE TABLE IF NOT EXISTS ai_reception (
        client_id TEXT PRIMARY KEY,
        stage TEXT NOT NULL DEFAULT 'collect',
        booking JSONB NOT NULL DEFAULT '{}'::jsonb,
        lead_id TEXT,
        pending_reply TEXT NOT NULL DEFAULT '',
        paused_until TIMESTAMPTZ,
        updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
      )`;
    await sql()`ALTER TABLE ai_reception ADD COLUMN IF NOT EXISTS nudged_at TIMESTAMPTZ`;
  })().catch((e) => {
    _ready = null;
    throw e;
  });
  return _ready;
}

/** A conversation untouched for 3 days starts over as a new request. */
const STALE_MS = 3 * 86_400_000;

export async function loadState(clientId: string, now = new Date()): Promise<ReceptionState> {
  const fresh: ReceptionState = {
    clientId,
    stage: "collect",
    booking: emptyBooking(),
    leadId: null,
    pendingReply: "",
    pausedUntil: null,
  };
  if (!dbAvailable()) return fresh;
  await ensureReception();
  const [r] = await sql()<
    {
      stage: Stage;
      booking: unknown;
      lead_id: string | null;
      pending_reply: string;
      paused_until: Date | string | null;
      updated_at: Date | string;
      revision: string;
    }[]
  >`SELECT *, updated_at::text AS revision FROM ai_reception WHERE client_id = ${clientId}`;
  if (!r) return fresh;
  const age = now.getTime() - new Date(r.updated_at).getTime();
  // Paid or long-quiet conversations: the next message is a new request.
  if (age > STALE_MS || (r.stage === "paid" && age > 12 * 3600_000)) return fresh;
  return {
    clientId,
    stage: r.stage,
    booking: mergeBooking(emptyBooking(), r.booking),
    leadId: r.lead_id,
    pendingReply: r.pending_reply ?? "",
    pausedUntil: r.paused_until ? new Date(r.paused_until) : null,
    updatedAt: new Date(r.updated_at),
    revision: r.revision,
  };
}

export async function saveState(st: ReceptionState): Promise<string> {
  await ensureReception();
  const s = sql();
  const [receipt] = await s<{ revision: string }[]>`
    INSERT INTO ai_reception (client_id, stage, booking, lead_id, pending_reply, paused_until, updated_at)
    VALUES (${st.clientId}, ${st.stage}, ${s.json(st.booking as never)}::jsonb, ${st.leadId},
      ${st.pendingReply.slice(0, 1000)}, ${st.pausedUntil?.toISOString() ?? null}, now())
    ON CONFLICT (client_id) DO UPDATE SET stage = EXCLUDED.stage, booking = EXCLUDED.booking,
      lead_id = EXCLUDED.lead_id, pending_reply = EXCLUDED.pending_reply,
      paused_until = EXCLUDED.paused_until, nudged_at = NULL, updated_at = now()
    RETURNING updated_at::text AS revision`;
  if (!receipt?.revision) throw new Error("Reception state unavailable");
  return receipt.revision;
}

/** A manager's approval applies to exactly the draft seen on that card. */
export function receptionDraftKey(clientId: string, revision: string, text: string): string {
  return createHash("sha256")
    .update(JSON.stringify([clientId, revision, text]))
    .digest("hex")
    .slice(0, 16);
}

/** Consume once, only if the exact draft still exists and a human has not superseded it. */
export async function claimReceptionDraft(st: ReceptionState, key: string): Promise<boolean> {
  if (
    !st.revision ||
    !st.pendingReply ||
    receptionDraftKey(st.clientId, st.revision, st.pendingReply) !== key
  )
    return false;
  await ensureReception();
  const rows = await sql()`
    UPDATE ai_reception r SET pending_reply = '', updated_at = now()
    WHERE client_id = ${st.clientId} AND updated_at = ${st.revision}::text::timestamptz
      AND pending_reply = ${st.pendingReply}
      AND NOT EXISTS (SELECT 1 FROM client_messages m WHERE m.client_id::text = r.client_id
        AND m.direction = 'out' AND m.delivered AND m.author IS NOT NULL
        AND m.author NOT IN ('бот','CRM','система') AND m.created_at >= r.updated_at)
    RETURNING client_id`;
  return rows.length === 1;
}

/** Move a conversation from one stage to another; false when it was elsewhere. */
export async function moveStage(clientId: string, from: Stage[], to: Stage): Promise<boolean> {
  await ensureReception();
  const rows = await sql()`
    UPDATE ai_reception SET stage = ${to}, updated_at = now()
    WHERE client_id = ${clientId} AND stage = ANY(${from}) RETURNING client_id`;
  return rows.length > 0;
}

// ── One turn ──

export type TurnResult =
  { ok: true; step: Step; provider: string; model: string } | { ok: false; why: string };

export async function receptionTurn(input: {
  clientId: string;
  settings: AiStaffSettings;
  state: ReceptionState;
  brand: string;
  catalogue: Catalogue;
  transcript: string;
  quote?: Quote | null;
  ask?: typeof aiStaffAsk;
}): Promise<TurnResult> {
  const prompt = buildReceptionPrompt(input);
  const ask = input.ask ?? aiStaffAsk;
  for (let i = 0; i < 2; i++) {
    const a = await ask(
      { task: "reception", system: prompt.system, user: prompt.user, json: true },
      { settings: input.settings },
    );
    if (!a.ok) return { ok: false, why: a.reason };
    const parsed = parseReceptionAnswer(a.json, input.state.booking);
    // An invented price is worse than no answer: ask again, then hand over.
    if (parsed && !pricesAreKnown(parsed.reply, input.catalogue, input.quote)) continue;
    if (parsed)
      return { ok: true, step: decide(input.state, parsed), provider: a.provider, model: a.model };
  }
  return { ok: false, why: "unusable" };
}

// ── The duty officer: one gentle follow-up when a conversation stalls ──

export type Stalled = { clientId: string; stage: Stage; booking: Booking; leadId: string | null };

/**
 * Conversations waiting on the guest: details half-collected for 2 hours,
 * payment details sent 6 hours ago, a filed request nobody confirmed in 2 hours.
 * Each conversation gets at most one follow-up until it moves again.
 */
export async function stalledConversations(limit = 20): Promise<Stalled[]> {
  if (!dbAvailable()) return [];
  await ensureReception();
  const rows = await sql()<
    { client_id: string; stage: Stage; booking: unknown; lead_id: string | null }[]
  >`
    SELECT client_id, stage, booking, lead_id FROM ai_reception
    WHERE nudged_at IS NULL
    AND NOT EXISTS (SELECT 1 FROM client_messages m WHERE m.client_id::text = ai_reception.client_id
      AND m.direction = 'out' AND m.delivered AND m.author IS NOT NULL
      AND m.author NOT IN ('бот','CRM','система') AND m.created_at >= ai_reception.updated_at)
    AND (
      (stage = 'collect' AND updated_at < now() - interval '2 hours' AND updated_at > now() - interval '24 hours')
      OR (stage = 'await_payment' AND updated_at < now() - interval '6 hours' AND updated_at > now() - interval '48 hours')
      OR (stage = 'booked' AND updated_at < now() - interval '2 hours' AND updated_at > now() - interval '24 hours'))
    ORDER BY updated_at ASC LIMIT ${limit}`;
  return rows.map((r) => ({
    clientId: r.client_id,
    stage: r.stage,
    booking: mergeBooking(emptyBooking(), r.booking),
    leadId: r.lead_id,
  }));
}

/** Claim a conversation's one follow-up; true only for the first caller. */
export async function claimNudge(clientId: string): Promise<boolean> {
  await ensureReception();
  const rows = await sql()`
    UPDATE ai_reception SET nudged_at = now()
    WHERE client_id = ${clientId} AND nudged_at IS NULL
      AND NOT EXISTS (SELECT 1 FROM client_messages m WHERE m.client_id::text = ai_reception.client_id
        AND m.direction = 'out' AND m.delivered AND m.author IS NOT NULL
        AND m.author NOT IN ('бот','CRM','система') AND m.created_at >= ai_reception.updated_at)
    RETURNING client_id`;
  return rows.length > 0;
}

const MISSING_ASK: Record<"ru" | "en", Partial<Record<keyof Booking, string>>> = {
  ru: { city: "город", date: "дату", time: "время" },
  en: { city: "the city", date: "the date", time: "the time" },
};

/** The guest-facing follow-up, or null when the guest should not be written to. */
export function nudgeText(st: Stalled, lang: "ru" | "en", address: "ty" | "vy"): string | null {
  const ty = address === "ty";
  if (st.stage === "collect") {
    const ask = missingFields(st.booking)
      .map((k) => MISSING_ASK[lang][k])
      .filter(Boolean);
    if (lang === "en")
      return ask.length
        ? `Just checking in: tell me ${ask.join(", ")} and I'll arrange everything for your evening.`
        : "Just checking in: shall I confirm the details we discussed?";
    if (!ask.length) return "Напоминаю о себе: подтвердить детали, которые мы обсудили?";
    return ty
      ? `Напоминаю о себе 🙂 Подскажи ${ask.join(", ")} — и я всё организую.`
      : `Напоминаю о себе 🙂 Подскажите ${ask.join(", ")} — и я всё организую.`;
  }
  if (st.stage === "await_payment")
    return lang === "en"
      ? "A gentle reminder: the booking is confirmed after the prepayment. Send the receipt here once it's done."
      : ty
        ? "Небольшое напоминание: бронь подтверждается после предоплаты. Как оплатишь — пришли чек сюда в чат."
        : "Небольшое напоминание: бронь подтверждается после предоплаты. Как оплатите — пришлите чек сюда в чат.";
  return null;
}
