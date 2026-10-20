import crypto from "node:crypto";
import { dbAvailable, ensureSchema, sql } from "./db";

// "Живое доказательство": a guest asks a model to prove she is real, and she
// answers with a Telegram video message (a round "кружок") saying the guest's
// personal code word. A кружок is filmed live in Telegram, so a stolen photo
// set can't produce one, and the code word proves it was made for this guest
// right now. The bot delivers it with protect_content (no saving, no
// forwarding) and stores nothing of the video itself: only the request.
//
// Who records: whoever answers the profile's anonymous chat (the model's own
// account, else the person who placed the profile, else the agency team; see
// chatTarget in model-chat.ts). She can always decline.

export type ProofStatus = "pending" | "delivered" | "declined" | "expired";

export type LiveProof = {
  id: string;
  profile_id: string;
  profile_name: string;
  client_tg_id: number;
  /** 0 = the agency team (any manager with the "leads" right). */
  responder_tg_id: number;
  code: string;
  locale: string;
  status: ProofStatus;
  created_at: string;
  delivered_at: string | null;
};

/** A request waits this long for the кружок, then closes itself. */
export const PROOF_TTL_HOURS = 24;
/** New requests a guest may send per 24 hours (each one disturbs a model). */
export const MAX_PROOFS_PER_DAY = 3;
/** Requests are kept this long for the numbers, then deleted. */
export const PROOF_RETENTION_DAYS = 60;
/** A кружок shorter than this can't carry a face and a spoken word. */
export const MIN_SECONDS = 2;

// Short, easy to pronounce and impossible to mishear. Russian words for
// Russian guests; English ones otherwise (models read them out easily).
// prettier-ignore
const WORDS = {
  ru: [
    "янтарь", "маяк", "вишня", "комета", "лаванда", "орбита", "сапфир", "ветер",
    "жасмин", "полночь", "гранат", "мистраль", "бархат", "лагуна", "пион", "созвездие",
    "корица", "мираж", "сирень", "фрегат", "агат", "оливка", "рассвет", "кедр",
  ],
  en: [
    "amber", "harbor", "cherry", "comet", "velvet", "orbit", "sapphire", "breeze",
    "jasmine", "midnight", "garnet", "lagoon", "peony", "cinnamon", "mirage", "lilac",
    "falcon", "olive", "sunrise", "cedar", "marble", "coral", "maple", "silver",
  ],
} as const;

/** "янтарь 47": a word in the guest's language and a two-digit number. */
export function makeCode(locale: string, rand: (n: number) => number = crypto.randomInt): string {
  const words = locale.startsWith("ru") ? WORDS.ru : WORDS.en;
  return `${words[rand(words.length)]} ${10 + rand(90)}`;
}

/** Whether a video message may serve as a proof: filmed, not forwarded, not empty. */
export function acceptableVideoNote(m: {
  video_note?: { duration?: number };
  forward_origin?: unknown;
  forward_date?: number;
}): "ok" | "forwarded" | "short" | "none" {
  if (!m.video_note) return "none";
  if (m.forward_origin || m.forward_date) return "forwarded";
  if ((m.video_note.duration ?? 0) < MIN_SECONDS) return "short";
  return "ok";
}

let _ready: Promise<void> | null = null;

export function ensureLiveProofSchema(): Promise<void> {
  _ready ??= (async () => {
    await ensureSchema();
    const s = sql();
    await s`
      CREATE TABLE IF NOT EXISTS live_proofs (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        profile_id UUID NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
        client_tg_id BIGINT NOT NULL,
        responder_tg_id BIGINT NOT NULL,
        code TEXT NOT NULL,
        locale TEXT NOT NULL DEFAULT 'ru',
        status TEXT NOT NULL DEFAULT 'pending',
        created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        delivered_at TIMESTAMPTZ
      )`;
    await s`CREATE INDEX IF NOT EXISTS live_proofs_client ON live_proofs (client_tg_id, created_at)`;
    await s`CREATE INDEX IF NOT EXISTS live_proofs_profile ON live_proofs (profile_id, status)`;
    // The request messages the recorders got: a Reply with a кружок to one of
    // them answers that request.
    await s`
      CREATE TABLE IF NOT EXISTS live_proof_prompts (
        chat_id BIGINT NOT NULL,
        message_id BIGINT NOT NULL,
        proof_id UUID NOT NULL REFERENCES live_proofs(id) ON DELETE CASCADE,
        PRIMARY KEY (chat_id, message_id)
      )`;
    // "Записать" pressed: this account's next кружок answers this request.
    await s`
      CREATE TABLE IF NOT EXISTS live_proof_armed (
        tg_user_id BIGINT PRIMARY KEY,
        proof_id UUID NOT NULL REFERENCES live_proofs(id) ON DELETE CASCADE,
        armed_at TIMESTAMPTZ NOT NULL DEFAULT now()
      )`;
  })().catch((e) => {
    _ready = null;
    throw e;
  });
  return _ready;
}

const cols = () => sql()`
  l.id, l.profile_id, p.name AS profile_name, l.client_tg_id, l.responder_tg_id, l.code,
  l.locale, l.status, l.created_at, l.delivered_at`;

function norm(r: LiveProof): LiveProof {
  return { ...r, client_tg_id: Number(r.client_tg_id), responder_tg_id: Number(r.responder_tg_id) };
}

export async function getProof(id: string): Promise<LiveProof | null> {
  if (!dbAvailable() || !/^[0-9a-f-]{36}$/i.test(id)) return null;
  await ensureLiveProofSchema();
  const [r] = await sql()<LiveProof[]>`
    SELECT ${cols()} FROM live_proofs l JOIN profiles p ON p.id = l.profile_id
    WHERE l.id = ${id}`;
  return r ? norm(r) : null;
}

export type CreateResult =
  { ok: true; proof: LiveProof; created: boolean } | { ok: false; reason: "limit" };

/**
 * A request from this guest for this profile: the open one if there is one
 * (a second tap must not disturb the model twice), else a new one within the
 * daily limit.
 */
export async function createProof(input: {
  profileId: string;
  clientId: number;
  responder: number;
  locale: string;
}): Promise<CreateResult> {
  await ensureLiveProofSchema();
  const s = sql();
  const [open] = await s<{ id: string }[]>`
    SELECT id FROM live_proofs
    WHERE profile_id = ${input.profileId} AND client_tg_id = ${input.clientId}
      AND status = 'pending'
      AND created_at > now() - make_interval(hours => ${PROOF_TTL_HOURS})
    ORDER BY created_at DESC LIMIT 1`;
  if (open) return { ok: true, proof: (await getProof(open.id))!, created: false };
  const [n] = await s<{ n: number }[]>`
    SELECT count(*)::int AS n FROM live_proofs
    WHERE client_tg_id = ${input.clientId} AND created_at > now() - interval '24 hours'`;
  if ((n?.n ?? 0) >= MAX_PROOFS_PER_DAY) return { ok: false, reason: "limit" };
  const [row] = await s<{ id: string }[]>`
    INSERT INTO live_proofs (profile_id, client_tg_id, responder_tg_id, code, locale)
    VALUES (${input.profileId}, ${input.clientId}, ${input.responder},
      ${makeCode(input.locale)}, ${input.locale.slice(0, 8)})
    RETURNING id`;
  return { ok: true, proof: (await getProof(row.id))!, created: true };
}

export async function rememberPrompt(chatId: number, messageId: number, proofId: string) {
  await ensureLiveProofSchema();
  await sql()`
    INSERT INTO live_proof_prompts (chat_id, message_id, proof_id)
    VALUES (${chatId}, ${messageId}, ${proofId}) ON CONFLICT DO NOTHING`;
}

export async function promptsOf(
  proofId: string,
): Promise<{ chat_id: number; message_id: number }[]> {
  await ensureLiveProofSchema();
  const rows = await sql()<{ chat_id: string; message_id: string }[]>`
    SELECT chat_id, message_id FROM live_proof_prompts WHERE proof_id = ${proofId}`;
  return rows.map((r) => ({ chat_id: Number(r.chat_id), message_id: Number(r.message_id) }));
}

export async function proofForPrompt(chatId: number, messageId: number): Promise<string | null> {
  if (!dbAvailable()) return null;
  await ensureLiveProofSchema();
  const [r] = await sql()<{ proof_id: string }[]>`
    SELECT proof_id FROM live_proof_prompts WHERE chat_id = ${chatId} AND message_id = ${messageId}`;
  return r?.proof_id ?? null;
}

/** "Записать": the next кружок from this account answers this request (for 15 minutes). */
export async function arm(userId: number, proofId: string): Promise<void> {
  await ensureLiveProofSchema();
  await sql()`
    INSERT INTO live_proof_armed (tg_user_id, proof_id) VALUES (${userId}, ${proofId})
    ON CONFLICT (tg_user_id) DO UPDATE SET proof_id = EXCLUDED.proof_id, armed_at = now()`;
}

export async function armedProof(userId: number): Promise<string | null> {
  if (!dbAvailable()) return null;
  await ensureLiveProofSchema();
  const [r] = await sql()<{ proof_id: string }[]>`
    SELECT proof_id FROM live_proof_armed
    WHERE tg_user_id = ${userId} AND armed_at > now() - interval '15 minutes'`;
  return r?.proof_id ?? null;
}

export async function disarm(userId: number): Promise<void> {
  await ensureLiveProofSchema();
  await sql()`DELETE FROM live_proof_armed WHERE tg_user_id = ${userId}`;
}

/**
 * Close a pending request (delivered or declined). False when it was no
 * longer pending: someone else on the team already answered, or it expired.
 */
export async function closeProof(id: string, status: "delivered" | "declined"): Promise<boolean> {
  await ensureLiveProofSchema();
  const rows = await sql()`
    UPDATE live_proofs
    SET status = ${status}, delivered_at = CASE WHEN ${status} = 'delivered' THEN now() END
    WHERE id = ${id} AND status = 'pending'
      AND created_at > now() - make_interval(hours => ${PROOF_TTL_HOURS})
    RETURNING id`;
  return rows.length > 0;
}

/** Requests that waited too long: closed here, the guest is told by the caller. */
export async function takeExpiredProofs(limit = 50): Promise<LiveProof[]> {
  if (!dbAvailable()) return [];
  await ensureLiveProofSchema();
  const s = sql();
  const ids = await s<{ id: string }[]>`
    UPDATE live_proofs SET status = 'expired'
    WHERE id IN (
      SELECT id FROM live_proofs
      WHERE status = 'pending'
        AND created_at <= now() - make_interval(hours => ${PROOF_TTL_HOURS})
      ORDER BY created_at LIMIT ${limit})
    RETURNING id`;
  await s`
    DELETE FROM live_proofs
    WHERE created_at < now() - make_interval(days => ${PROOF_RETENTION_DAYS})`;
  const out: LiveProof[] = [];
  for (const { id } of ids) {
    const p = await getProof(id);
    if (p) out.push(p);
  }
  return out;
}

/** Proofs a profile delivered in the last 30 days, for the trust line on its card. */
export async function deliveredCounts(profileIds: string[]): Promise<Map<string, number>> {
  const out = new Map<string, number>();
  if (!dbAvailable() || !profileIds.length) return out;
  await ensureLiveProofSchema();
  const rows = await sql()<{ profile_id: string; n: number }[]>`
    SELECT profile_id, count(*)::int AS n FROM live_proofs
    WHERE status = 'delivered' AND delivered_at > now() - interval '30 days'
      AND profile_id = ANY(${profileIds}::uuid[])
    GROUP BY profile_id`;
  for (const r of rows) out.set(r.profile_id, r.n);
  return out;
}

/** The guest erased their data: their requests go too. */
export async function eraseClientProofs(userId: number): Promise<void> {
  if (!dbAvailable()) return;
  await ensureLiveProofSchema();
  await sql()`DELETE FROM live_proofs WHERE client_tg_id = ${userId}`;
}

export type ProofStats = { asked: number; delivered: number; declined: number; expired: number };

/** For the owner: the last 30 days. */
export async function proofStats(): Promise<ProofStats> {
  await ensureLiveProofSchema();
  const [r] = await sql()<ProofStats[]>`
    SELECT count(*)::int AS asked,
      count(*) FILTER (WHERE status = 'delivered')::int AS delivered,
      count(*) FILTER (WHERE status = 'declined')::int AS declined,
      count(*) FILTER (WHERE status = 'expired')::int AS expired
    FROM live_proofs WHERE created_at > now() - interval '30 days'`;
  return r ?? { asked: 0, delivered: 0, declined: 0, expired: 0 };
}
