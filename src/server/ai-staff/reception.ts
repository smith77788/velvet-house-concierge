import { dbAvailable, ensureSchema, sql } from "../db";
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

export function bookingSummary(b: Booking): string {
  return BOOKING_FIELDS.filter((k) => b[k])
    .map((k) => `${FIELD_LABEL[k]}: ${b[k]}`)
    .join("\n");
}

export type Catalogue = { name: string; city: string }[];

export function buildReceptionPrompt(input: {
  settings: AiStaffSettings;
  brand: string;
  catalogue: Catalogue;
  state: ReceptionState;
  transcript: string;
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
        .map((p) => `${p.name} (${p.city})`)
        .join(", ")
    : "каталог пуст";
  const system = [
    `Ты — ${s.name}, личный консьерж агентства «${input.brand}» в Telegram. Агентство организует сопровождение: ужины, светские мероприятия, поездки, деловые события. Только 18+.`,
    `Твоя задача — вежливо и быстро помочь гостю оформить заявку: город, дата, время, длительность, анкета (или пожелания, если выбрать предлагают нам), имя для обращения.`,
    `Стиль: ${TONE_PROMPT[s.tone]} Обращайся к гостю ${you}. Отвечай на языке гостя. 1–3 коротких предложения, без канцелярита${s.emoji ? ", максимум одно уместное эмодзи" : ", без эмодзи"}.`,
    "Жёсткие правила:",
    "— Никогда не обсуждай интимные или сексуальные услуги, не обещай их и не используй откровенных слов. Если гость спрашивает об этом — спокойно скажи, что агентство организует сопровождение и встречи, а все личные договорённости вне правил агентства не обсуждаются; верни разговор к деталям встречи.",
    "— Не называй цены и суммы: стоимость указана в анкете, точную сумму подтвердит менеджер.",
    "— Не обещай, что девушка свободна: свободное время подтверждает менеджер.",
    "— Никогда не пиши реквизиты, номера карт, телефоны, ссылки и @ники — реквизиты гостю отправляет система отдельно.",
    "— Не выдумывай анкеты: называй только имена из каталога ниже.",
    '— Если гость хочет живого человека, жалуется или вопрос сложный — intent "human" и скажи, что передаёшь менеджеру.',
    s.rules ? `Правила владельца (важнее стиля):\n${s.rules}` : "",
    `Каталог (имя и город): ${catalogue}`,
    `Этап: ${stageNote[state.stage]}`,
    'Ответь только JSON: {"reply": "текст гостю", "booking": {"name": "", "city": "", "date": "", "time": "", "duration": "", "profile": "", "wishes": ""}, "intent": "booking|question|human|other", "confirmed": false}.',
    "В booking — только то, что гость сказал сам (дату пиши как «25 ноября» или «завтра, 25.11»); пустые поля оставь пустыми.",
  ]
    .filter(Boolean)
    .join("\n");
  const known = bookingSummary(state.booking);
  const user = [
    known ? `Уже известно:\n${known}` : "Пока ничего не известно.",
    `Переписка (последние сообщения):\n${input.transcript}`,
  ].join("\n\n");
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
  const ready = state.stage === "collect" && a.confirmed && missingFields(a.booking).length === 0;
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
  // A manager wrote in the last 3 hours: it is their conversation now.
  if (lastManagerAnswerAt && now.getTime() - lastManagerAnswerAt.getTime() < 3 * 3600_000)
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
    }[]
  >`SELECT * FROM ai_reception WHERE client_id = ${clientId}`;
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
  };
}

export async function saveState(st: ReceptionState): Promise<void> {
  await ensureReception();
  const s = sql();
  await s`
    INSERT INTO ai_reception (client_id, stage, booking, lead_id, pending_reply, paused_until, updated_at)
    VALUES (${st.clientId}, ${st.stage}, ${s.json(st.booking as never)}::jsonb, ${st.leadId},
      ${st.pendingReply.slice(0, 1000)}, ${st.pausedUntil?.toISOString() ?? null}, now())
    ON CONFLICT (client_id) DO UPDATE SET stage = EXCLUDED.stage, booking = EXCLUDED.booking,
      lead_id = EXCLUDED.lead_id, pending_reply = EXCLUDED.pending_reply,
      paused_until = EXCLUDED.paused_until, updated_at = now()`;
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
    if (parsed)
      return { ok: true, step: decide(input.state, parsed), provider: a.provider, model: a.model };
  }
  return { ok: false, why: "unusable" };
}
