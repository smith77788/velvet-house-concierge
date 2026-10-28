import { dbAvailable, ensureSchema, sql } from "./db";
import { ensureModelChatSchema } from "./model-chat";
import { getBusyDays } from "./calendar";
import { managedProfiles } from "./studio";
import { decide, normalizeRules, type AgentDecision, type AgentRules } from "@/lib/model-agent";

// Storage for «Агент модели» (rules and decision in src/lib/model-agent.ts,
// Telegram side in src/bot/model-agent.ts). A request that names a profile
// whose model linked her own Telegram account is queued here; the bot picks
// it up at once (a kick from deliverInquiry) or on its next sweep, decides by
// her rules and either answers for her or asks her one question.

export const ASK_TTL_MIN = 30;

let _ready: Promise<void> | null = null;

export function ensureModelAgentSchema(): Promise<void> {
  _ready ??= (async () => {
    await ensureSchema();
    await ensureModelChatSchema();
    const s = sql();
    await s`
      CREATE TABLE IF NOT EXISTS model_agent_rules (
        profile_id UUID PRIMARY KEY REFERENCES profiles(id) ON DELETE CASCADE,
        rules JSONB NOT NULL,
        updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
      )`;
    // One row per request and profile: queued → asked → yes / no / expired,
    // or straight to declined / confirmed / off by the rules.
    await s`
      CREATE TABLE IF NOT EXISTS model_agent_asks (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        lead_id UUID NOT NULL REFERENCES leads(id) ON DELETE CASCADE,
        profile_id UUID NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
        responder_tg_id BIGINT NOT NULL,
        state TEXT NOT NULL DEFAULT 'queued',
        reason TEXT,
        message_id BIGINT,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        asked_at TIMESTAMPTZ,
        answered_at TIMESTAMPTZ,
        UNIQUE (lead_id, profile_id)
      )`;
    // The guest's hour, when they named one («в девять вечера»): she sees it.
    await s`ALTER TABLE model_agent_asks ADD COLUMN IF NOT EXISTS time TEXT`;
    await s`CREATE INDEX IF NOT EXISTS model_agent_asks_state ON model_agent_asks (state, created_at)`;
  })().catch((e) => {
    _ready = null;
    throw e;
  });
  return _ready;
}

export async function getAgentRules(profileId: string): Promise<AgentRules> {
  await ensureModelAgentSchema();
  const [r] = await sql()<{ rules: unknown }[]>`
    SELECT rules FROM model_agent_rules WHERE profile_id = ${profileId}`;
  return normalizeRules(r?.rules);
}

export async function saveAgentRules(profileId: string, rules: AgentRules): Promise<void> {
  await ensureModelAgentSchema();
  const clean = normalizeRules(rules);
  await sql()`
    INSERT INTO model_agent_rules (profile_id, rules) VALUES (${profileId}, ${sql().json(clean)})
    ON CONFLICT (profile_id) DO UPDATE SET rules = EXCLUDED.rules, updated_at = now()`;
}

/** Profiles whose agent this person sets up: the ones whose chat is linked to their account. */
export async function agentProfiles(userId: number): Promise<{ id: string; name: string }[]> {
  const all = await managedProfiles(userId);
  return all.filter((p) => p.link === "chat").map((p) => ({ id: p.id, name: p.name }));
}

/** Whether this person may change this profile's agent. */
export async function canSetAgent(userId: number, profileId: string): Promise<boolean> {
  return (await agentProfiles(userId)).some((p) => p.id === profileId);
}

/**
 * Queue a new request for the model's agent. Only profiles whose model linked
 * her own account have an agent: the agency's own profiles stay with managers.
 */
export async function queueAgentForLead(
  leadId: string,
  profileId: string,
  time: string | null = null,
): Promise<boolean> {
  if (!dbAvailable()) return false;
  await ensureModelAgentSchema();
  const hhmm = time && /^\d{2}:\d{2}$/.test(time) ? time : null;
  const rows = await sql()<{ id: string }[]>`
    INSERT INTO model_agent_asks (lead_id, profile_id, responder_tg_id, time)
    SELECT ${leadId}, p.id, p.chat_tg_id, ${hhmm} FROM profiles p
    WHERE p.id = ${profileId} AND p.chat_tg_id IS NOT NULL
    ON CONFLICT (lead_id, profile_id) DO NOTHING
    RETURNING id`;
  return rows.length > 0;
}

export type AgentTask = {
  askId: string;
  leadId: string;
  profileId: string;
  profileName: string;
  responder: number;
  day: string | null;
  time: string | null;
  duration: string | null;
  city: string;
  guestName: string;
  decision: AgentDecision;
};

/**
 * Take queued requests and decide each one by its model's rules. Rows are
 * claimed (state 'deciding') so two sweeps never ask her twice.
 */
export async function takeAgentTasks(limit = 20): Promise<AgentTask[]> {
  if (!dbAvailable()) return [];
  await ensureModelAgentSchema();
  const rows = await sql()<
    {
      id: string;
      lead_id: string;
      profile_id: string;
      responder_tg_id: string;
      profile_name: string;
      date: string | null;
      time: string | null;
      duration: string | null;
      city: string;
      name: string;
      rules: unknown;
    }[]
  >`
    WITH claimed AS (
      UPDATE model_agent_asks SET state = 'deciding'
      WHERE id IN (
        SELECT a.id FROM model_agent_asks a
        WHERE a.state = 'queued'
          -- A request closed meanwhile (the guest cancelled it, a manager
          -- closed it) is never put to her; withdrawStaleAgentAsks drops it.
          AND EXISTS (SELECT 1 FROM leads l WHERE l.id = a.lead_id AND l.status <> 'closed')
        ORDER BY a.created_at LIMIT ${limit} FOR UPDATE OF a SKIP LOCKED)
      RETURNING id, lead_id, profile_id, responder_tg_id, time)
    SELECT c.id, c.lead_id, c.profile_id, c.responder_tg_id, p.name AS profile_name,
      l.date, c.time, l.duration, l.city, l.name, r.rules
    FROM claimed c
    JOIN leads l ON l.id = c.lead_id
    JOIN profiles p ON p.id = c.profile_id
    LEFT JOIN model_agent_rules r ON r.profile_id = c.profile_id`;
  const tasks: AgentTask[] = [];
  for (const r of rows) {
    const busy = new Set(await getBusyDays(r.profile_id, false));
    const day = r.date && /^\d{4}-\d{2}-\d{2}$/.test(r.date) ? r.date : null;
    tasks.push({
      askId: r.id,
      leadId: r.lead_id,
      profileId: r.profile_id,
      profileName: r.profile_name,
      responder: Number(r.responder_tg_id),
      day,
      time: r.time,
      duration: r.duration,
      city: r.city,
      guestName: r.name,
      decision: decide(normalizeRules(r.rules), { day, duration: r.duration, busyDays: busy }),
    });
  }
  return tasks;
}

/** Record what the agent did with a request. */
export async function settleAgentTask(
  askId: string,
  state: "asked" | "declined" | "confirmed" | "off" | "failed",
  extra: { reason?: string; messageId?: number } = {},
): Promise<void> {
  await sql()`
    UPDATE model_agent_asks SET state = ${state}, reason = ${extra.reason ?? null},
      message_id = ${extra.messageId ?? null},
      asked_at = CASE WHEN ${state} = 'asked' THEN now() ELSE asked_at END,
      answered_at = CASE WHEN ${state} = 'asked' THEN NULL ELSE now() END
    WHERE id = ${askId}`;
}

export type AnsweredAsk = {
  leadId: string;
  profileName: string;
  guestName: string;
  day: string | null;
  time: string | null;
  duration: string | null;
  messageId: number | null;
};

/** The model answered her question. Null when it was already answered or expired. */
export async function answerAgentAsk(
  askId: string,
  userId: number,
  yes: boolean,
): Promise<AnsweredAsk | null> {
  await ensureModelAgentSchema();
  const [r] = await sql()<
    {
      lead_id: string;
      profile_name: string;
      name: string;
      date: string | null;
      time: string | null;
      duration: string | null;
      message_id: string | null;
    }[]
  >`
    UPDATE model_agent_asks a SET state = ${yes ? "yes" : "no"}, answered_at = now()
    FROM leads l, profiles p
    WHERE a.id = ${askId} AND a.responder_tg_id = ${userId} AND a.state = 'asked'
      AND l.id = a.lead_id AND p.id = a.profile_id AND l.status <> 'closed'
    RETURNING a.lead_id, p.name AS profile_name, l.name, l.date, a.time, l.duration, a.message_id`;
  return r
    ? {
        leadId: r.lead_id,
        profileName: r.profile_name,
        guestName: r.name,
        day: r.date,
        time: r.time,
        duration: r.duration,
        messageId: r.message_id ? Number(r.message_id) : null,
      }
    : null;
}

/** Questions she left unanswered for ASK_TTL_MIN minutes: closed as expired. */
export async function expireAgentAsks(): Promise<(AnsweredAsk & { responder: number })[]> {
  if (!dbAvailable()) return [];
  await ensureModelAgentSchema();
  const rows = await sql()<
    {
      lead_id: string;
      profile_name: string;
      name: string;
      date: string | null;
      time: string | null;
      duration: string | null;
      message_id: string | null;
      responder_tg_id: string;
    }[]
  >`
    UPDATE model_agent_asks a SET state = 'expired', answered_at = now()
    FROM leads l, profiles p
    WHERE a.state = 'asked' AND a.asked_at < now() - make_interval(mins => ${ASK_TTL_MIN})
      AND l.id = a.lead_id AND p.id = a.profile_id
    RETURNING a.lead_id, p.name AS profile_name, l.name, l.date, a.time, l.duration, a.message_id,
      a.responder_tg_id`;
  return rows.map((r) => ({
    leadId: r.lead_id,
    profileName: r.profile_name,
    guestName: r.name,
    day: r.date,
    time: r.time,
    duration: r.duration,
    messageId: r.message_id ? Number(r.message_id) : null,
    responder: Number(r.responder_tg_id),
  }));
}

/** A question to her that no longer stands: the old message is edited to say so. */
export type StaleAsk = {
  leadId: string;
  responder: number;
  messageId: number | null;
  day: string | null;
  time: string | null;
  duration: string | null;
};

/**
 * Questions about requests that were closed meanwhile (the guest cancelled
 * in "My requests", a manager closed it): queued ones are dropped, asked
 * ones are withdrawn and returned so the bot can edit her message. Without
 * this she would be asked about a meeting that no longer exists, and her
 * "yes" would reach the managers as if it did.
 */
export async function withdrawStaleAgentAsks(): Promise<StaleAsk[]> {
  if (!dbAvailable()) return [];
  await ensureModelAgentSchema();
  const s = sql();
  await s`
    UPDATE model_agent_asks a SET state = 'withdrawn', answered_at = now()
    FROM leads l
    WHERE a.state = 'queued' AND l.id = a.lead_id AND l.status = 'closed'`;
  const rows = await s<
    {
      lead_id: string;
      responder_tg_id: string;
      message_id: string | null;
      date: string | null;
      time: string | null;
      duration: string | null;
    }[]
  >`
    UPDATE model_agent_asks a SET state = 'withdrawn', answered_at = now()
    FROM leads l
    WHERE a.state = 'asked' AND l.id = a.lead_id AND l.status = 'closed'
    RETURNING a.lead_id, a.responder_tg_id, a.message_id, l.date, a.time, l.duration`;
  return rows.map((r) => ({
    leadId: r.lead_id,
    responder: Number(r.responder_tg_id),
    messageId: r.message_id ? Number(r.message_id) : null,
    day: r.date,
    time: r.time,
    duration: r.duration,
  }));
}

/**
 * The guest moved the request to another day: whatever she was asked or
 * answered was about the old date. Mark the questions 'moved'; the next sweep
 * edits her old message (takeMovedAgentAsks) and asks again for the new day.
 */
export async function markAgentAsksMoved(leadId: string): Promise<number> {
  if (!dbAvailable()) return 0;
  await ensureModelAgentSchema();
  const rows = await sql()`
    UPDATE model_agent_asks SET state = 'moved'
    WHERE lead_id = ${leadId} AND state NOT IN ('queued', 'deciding', 'moved', 'withdrawn')
    RETURNING id`;
  return rows.length;
}

/** Moved questions go back to the queue; returns her old messages to edit. */
export async function takeMovedAgentAsks(): Promise<StaleAsk[]> {
  if (!dbAvailable()) return [];
  await ensureModelAgentSchema();
  const rows = await sql()<
    {
      lead_id: string;
      responder_tg_id: string;
      message_id: string | null;
      time: string | null;
      duration: string | null;
    }[]
  >`
    WITH m AS (
      SELECT id, message_id FROM model_agent_asks
      WHERE state = 'moved' FOR UPDATE SKIP LOCKED)
    UPDATE model_agent_asks a
    SET state = 'queued', message_id = NULL, reason = NULL, asked_at = NULL, answered_at = NULL
    FROM m
    WHERE a.id = m.id
    RETURNING a.lead_id, a.responder_tg_id, m.message_id, a.time,
      (SELECT duration FROM leads WHERE id = a.lead_id) AS duration`;
  return rows.map((r) => ({
    leadId: r.lead_id,
    responder: Number(r.responder_tg_id),
    messageId: r.message_id ? Number(r.message_id) : null,
    day: null,
    time: r.time,
    duration: r.duration,
  }));
}

/** Requests stuck in 'deciding' (a crash mid-sweep) go back to the queue. */
export async function requeueStuckAgentTasks(): Promise<void> {
  if (!dbAvailable()) return;
  await ensureModelAgentSchema();
  await sql()`
    UPDATE model_agent_asks SET state = 'queued'
    WHERE state = 'deciding' AND created_at < now() - interval '5 minutes'`;
}

// The bot registers how to wake it; deliverInquiry calls this so a new
// request reaches the model at once instead of on the next sweep. Shared on
// globalThis: the bot and the server functions load separate module copies.
const KICK = "__vhModelAgentKick";

export function setAgentKick(fn: (() => void) | null): void {
  (globalThis as Record<string, unknown>)[KICK] = fn;
}

export function kickAgent(): void {
  const fn = (globalThis as Record<string, unknown>)[KICK];
  if (typeof fn === "function") (fn as () => void)();
}
