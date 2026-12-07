import { dbAvailable, ensureSchema, sql } from "./db";
import { deliverInquiry } from "./inquiry";
import { ensureModelAgentSchema, kickAgent, queueAgentForLead } from "./model-agent";
import { llmAvailable, llmJson } from "./llm";
import { ensureCalendarSchema } from "./calendar";
import { parseEvening, mergeAsk, type EveningAsk } from "@/lib/evening-parse";
import { CITIES, getCity } from "@/lib/cities";
import { DURATION_LABEL } from "@/lib/durations";
import { FRESH_DAYS } from "@/lib/freshness";
import { ruDay } from "@/lib/model-agent";
import { priceGuideOf, type PriceGuide } from "@/lib/price-guide";

// «Вечер одной фразой» (bot side in src/bot/evening.ts). The guest says what
// they want in one sentence; the request is read (rules, plus a free AI model
// when one is configured), the best-fitting free profiles are picked, and each
// model's agent is asked at once (src/server/model-agent.ts). The guest
// watches the answers arrive in one message and picks among those who said
// yes. Managers get one request card with the guest's own words, as always.

export const MAX_CANDIDATES = 4;

export type Candidate = {
  id: string;
  name: string;
  agent: boolean;
  /** Her price guide when the profile shows one: the guest sees it next to «yes». */
  price?: PriceGuide | null;
};

let _ready: Promise<void> | null = null;

export function ensureEveningSchema(): Promise<void> {
  _ready ??= (async () => {
    await ensureSchema();
    await ensureModelAgentSchema();
    await ensureCalendarSchema();
    await sql()`
      CREATE TABLE IF NOT EXISTS agent_evenings (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        lead_id UUID NOT NULL UNIQUE REFERENCES leads(id) ON DELETE CASCADE,
        tg_user_id BIGINT NOT NULL,
        message_id BIGINT,
        ask JSONB NOT NULL,
        candidates JSONB NOT NULL,
        state TEXT NOT NULL DEFAULT 'open',
        locale TEXT NOT NULL DEFAULT 'ru',
        picked_profile_id UUID,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now()
      )`;
    // The evening's own topic in the guest's chat, when the bot has topics on.
    await sql()`ALTER TABLE agent_evenings ADD COLUMN IF NOT EXISTS topic_id BIGINT`;
  })().catch((e) => {
    _ready = null;
    throw e;
  });
  return _ready;
}

const AI_SYSTEM = (today: string) =>
  [
    "You read one message from a guest of a private companion agency and return ONLY a JSON object.",
    `Today is ${today}. Keys (omit what the guest did not say):`,
    '"day": "YYYY-MM-DD", "time": "HH:MM" (24h; "девять вечера" = "21:00"),',
    '"duration": one of "2h","3h","evening","dinner","24h","weekend","travel",',
    `"citySlug": one of ${CITIES.map((c) => `"${c.slug}"`).join(",")},`,
    '"names": [profile names the guest mentioned], "likeBefore": true when they ask for the same as last time.',
    "No other keys, no prose.",
  ].join("\n");

/** Read the guest's sentence: rules first, a free AI model over them when configured. */
export async function readEvening(text: string, today: string): Promise<EveningAsk> {
  const names = dbAvailable()
    ? (
        await sql()<{ name: string }[]>`
          SELECT DISTINCT name FROM profiles WHERE status = 'published' AND NOT private`
      ).map((r) => r.name)
    : [];
  const base = parseEvening(text, today, names);
  if (!llmAvailable()) return base;
  const ai = await llmJson(AI_SYSTEM(today), text);
  return mergeAsk(base, ai as Partial<EveningAsk> | null);
}

/** The guest's city from their last request, for a sentence that names none. */
export async function lastCityOf(tgUserId: number): Promise<string | null> {
  if (!dbAvailable()) return null;
  const rows = await sql()<{ city: string }[]>`
    SELECT city FROM leads WHERE tg_user_id = ${tgUserId} ORDER BY created_at DESC LIMIT 5`;
  for (const r of rows) {
    const hit = CITIES.find((c) => c.slug === r.city || c.ru === r.city || c.en === r.city);
    if (hit) return hit.slug;
  }
  return null;
}

/**
 * Who to ask: published public profiles in the city, free that day. Named
 * profiles first, then the guest's earlier choices (always: "как в прошлый раз"
 * is the usual wish), then models with an agent
 * (they answer in a minute), then the catalogue's own order.
 */
export async function pickCandidates(ask: EveningAsk, tgUserId: number): Promise<Candidate[]> {
  if (!dbAvailable() || !ask.citySlug) return [];
  await ensureEveningSchema();
  const names = ask.names.map((n) => n.toLowerCase());
  const rows = await sql()<
    {
      id: string;
      name: string;
      agent: boolean;
      price_from: number | null;
      price_currency: string | null;
      price_unit: string | null;
    }[]
  >`
    SELECT p.id, p.name, (p.chat_tg_id IS NOT NULL) AS agent,
      p.price_from, p.price_currency, p.price_unit
    FROM profiles p
    WHERE p.status = 'published' AND NOT p.private AND p.city_slug = ${ask.citySlug}
      AND p.updated_at > now() - ${FRESH_DAYS}::int * interval '1 day'
      AND p.updated_at <= now()
      AND p.availability <> 'unavailable'
      AND (${ask.day}::date IS NULL OR NOT EXISTS (
        SELECT 1 FROM profile_busy_days b WHERE b.profile_id = p.id AND b.day = ${ask.day}::date))
    ORDER BY
      (lower(p.name) = ANY(${names})) DESC,
      EXISTS (
        SELECT 1 FROM leads l WHERE l.tg_user_id = ${tgUserId} AND l.profile_id = p.id) DESC,
      (p.chat_tg_id IS NOT NULL) DESC,
      p.featured DESC, p.updated_at DESC
    LIMIT ${MAX_CANDIDATES}`;
  return rows.map((r) => ({
    id: r.id,
    name: r.name,
    agent: r.agent,
    price: priceGuideOf(r.price_from, r.price_currency, r.price_unit),
  }));
}

/** "завтра, 21:00, 3 часа, Москва" for the managers (Russian). */
export function askLineRu(ask: EveningAsk): string {
  return [
    ask.day ? ruDay(ask.day) : null,
    ask.time,
    ask.duration ? DURATION_LABEL[ask.duration].ru : null,
    ask.citySlug ? getCity(ask.citySlug)?.ru : null,
  ]
    .filter(Boolean)
    .join(", ");
}

export type StartedEvening = { id: string; leadId: string; candidates: Candidate[] };

/** File the request with the managers and ask every candidate's agent. */
export async function startEvening(input: {
  text: string;
  ask: EveningAsk;
  candidates: Candidate[];
  tg: { id: number; first_name?: string; username?: string };
  locale: string;
}): Promise<StartedEvening | null> {
  await ensureEveningSchema();
  const { ask, candidates, tg } = input;
  const city = ask.citySlug ? (getCity(ask.citySlug)?.ru ?? ask.citySlug) : "не указан";
  const res = await deliverInquiry(
    {
      name: (tg.first_name || "Гость").slice(0, 120).padEnd(2, "."),
      city,
      date: ask.day,
      duration: ask.duration ? DURATION_LABEL[ask.duration].ru : null,
      method: "telegram",
      contact: tg.username ? `@${tg.username}` : `tg:${tg.id}`,
      notes: [
        `🤖 Вечер одной фразой: «${input.text.slice(0, 600)}»`,
        ask.time ? `Время: ${ask.time}` : null,
        candidates.length
          ? `Агенты спрашивают: ${candidates.map((c) => c.name).join(", ")}`
          : "Свободных анкет под запрос не нашлось: нужен подбор менеджера.",
      ]
        .filter(Boolean)
        .join("\n"),
      locale: input.locale,
    },
    { id: tg.id, first_name: tg.first_name, username: tg.username },
    "вечер одной фразой",
  );
  if (!res.leadId) return null;
  const [row] = await sql()<{ id: string }[]>`
    INSERT INTO agent_evenings (lead_id, tg_user_id, ask, candidates, locale)
    VALUES (${res.leadId}, ${tg.id}, ${sql().json(ask)}, ${sql().json(candidates)}, ${input.locale})
    RETURNING id`;
  let queued = false;
  for (const c of candidates)
    if (await queueAgentForLead(res.leadId, c.id, ask.time)) queued = true;
  if (queued) kickAgent();
  return { id: row.id, leadId: res.leadId, candidates };
}

export async function setEveningMessage(
  id: string,
  messageId: number,
  topicId: number | null = null,
): Promise<void> {
  await sql()`
    UPDATE agent_evenings SET message_id = ${messageId}, topic_id = ${topicId} WHERE id = ${id}`;
}

export type CandidateState = "waiting" | "yes" | "no" | "manager";

export type EveningView = {
  id: string;
  leadId: string;
  tgUserId: number;
  messageId: number | null;
  /** The evening's topic in the guest's chat, or null for the main chat. */
  topicId: number | null;
  ask: EveningAsk;
  state: string;
  locale: "ru" | "en" | "ar";
  pickedProfileId: string | null;
  rows: (Candidate & { state: CandidateState })[];
};

const STATE_OF: Record<string, CandidateState> = {
  queued: "waiting",
  deciding: "waiting",
  asked: "waiting",
  yes: "yes",
  confirmed: "yes",
  no: "no",
  declined: "no",
  expired: "no",
};

/** The evening behind a request, with each candidate's answer so far. */
export async function eveningForLead(leadId: string): Promise<EveningView | null> {
  if (!dbAvailable()) return null;
  await ensureEveningSchema();
  const [e] = await sql()<
    {
      id: string;
      lead_id: string;
      tg_user_id: string;
      message_id: string | null;
      topic_id: string | null;
      ask: EveningAsk;
      candidates: Candidate[];
      state: string;
      locale: string;
      picked_profile_id: string | null;
    }[]
  >`SELECT * FROM agent_evenings WHERE lead_id = ${leadId}`;
  if (!e) return null;
  const asks = await sql()<{ profile_id: string; state: string }[]>`
    SELECT profile_id, state FROM model_agent_asks WHERE lead_id = ${leadId}`;
  const byProfile = new Map(asks.map((a) => [a.profile_id, a.state]));
  return {
    id: e.id,
    leadId: e.lead_id,
    tgUserId: Number(e.tg_user_id),
    messageId: e.message_id ? Number(e.message_id) : null,
    topicId: e.topic_id ? Number(e.topic_id) : null,
    ask: e.ask,
    state: e.state,
    locale: e.locale === "en" || e.locale === "ar" ? e.locale : "ru",
    pickedProfileId: e.picked_profile_id,
    rows: e.candidates.map((c) => {
      const s = byProfile.get(c.id);
      return { ...c, state: s ? (STATE_OF[s] ?? "manager") : "manager" };
    }),
  };
}

export async function eveningById(id: string): Promise<EveningView | null> {
  if (!dbAvailable()) return null;
  await ensureEveningSchema();
  const [r] = await sql()<
    { lead_id: string }[]
  >`SELECT lead_id FROM agent_evenings WHERE id = ${id}`;
  return r ? eveningForLead(r.lead_id) : null;
}

/**
 * The guest picked a model who said yes: the request now names her and the
 * managers confirm. Null when it is not theirs, not open, or she did not say yes.
 */
export async function pickEvening(
  id: string,
  tgUserId: number,
  profileId: string,
): Promise<{ view: EveningView; name: string } | null> {
  const view = await eveningById(id);
  if (!view || view.tgUserId !== tgUserId || view.state !== "open") return null;
  const row = view.rows.find((r) => r.id === profileId && r.state === "yes");
  if (!row) return null;
  const s = sql();
  const done = await s`
    UPDATE agent_evenings SET state = 'picked', picked_profile_id = ${profileId}
    WHERE id = ${id} AND state = 'open' RETURNING id`;
  if (!done.length) return null;
  await s`UPDATE leads SET profile_id = ${profileId}, profile_name = ${row.name} WHERE id = ${view.leadId}`;
  return { view: { ...view, state: "picked", pickedProfileId: profileId }, name: row.name };
}

/** A profile's name, while it is published and public. */
export async function publicProfileName(id: string): Promise<string | null> {
  if (!dbAvailable()) return null;
  const [p] = await sql()<{ name: string }[]>`
    SELECT name FROM profiles WHERE id = ${id} AND status = 'published' AND NOT private`;
  return p?.name ?? null;
}

export type ConfirmedEvening = {
  view: EveningView;
  name: string;
  /** The model's own account, when linked: she hears it is confirmed. */
  modelTgId: number | null;
};

/** A manager confirmed the guest's pick. Null when it was not waiting for that. */
export async function confirmEvening(id: string): Promise<ConfirmedEvening | null> {
  if (!dbAvailable()) return null;
  await ensureEveningSchema();
  const [r] = await sql()<{ lead_id: string; picked_profile_id: string }[]>`
    UPDATE agent_evenings SET state = 'confirmed'
    WHERE id = ${id} AND state = 'picked' RETURNING lead_id, picked_profile_id`;
  if (!r) return null;
  const view = await eveningForLead(r.lead_id);
  if (!view) return null;
  const [p] = await sql()<{ name: string; chat_tg_id: string | null }[]>`
    SELECT name, chat_tg_id FROM profiles WHERE id = ${r.picked_profile_id}`;
  return {
    view,
    name: p?.name ?? "",
    modelTgId: p?.chat_tg_id ? Number(p.chat_tg_id) : null,
  };
}
