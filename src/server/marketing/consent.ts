import { sql } from "../db";
import { ensureMarketingSchema } from "./schema";
import { mktAudit, type MarketingActor } from "./audit";
import { identityHash, subjectHash } from "./pii";
import { policyVerdict, type ChannelPolicy, type MarketingChannel } from "./policy";

// Marketing consent is separate from the consent a guest gives when sending a
// request (clients.consent_at). It is an append-only log per client and
// channel; the latest entry decides. The suppression list is global and keyed
// by identifier hashes, so it outlives the client card: an erased guest is
// never written to again or re-imported from someone else's list.

export const CONSENT_CHANNELS = ["tg_bot", "email", "sms"] as const;
export type ConsentChannel = (typeof CONSENT_CHANNELS)[number];
export type ConsentAction = "granted" | "withdrawn" | "reconfirm_needed";

export const CONSENT_TEXT_VERSION = "2026-10-v1";

export const SUPPRESSION_REASONS = [
  "withdrawn",
  "bot_blocked",
  "opt_out_button",
  "erased",
  "complaint",
  "minor_suspected",
  "legal",
  "forbidden_source",
] as const;
export type SuppressionReason = (typeof SUPPRESSION_REASONS)[number];

/** Reasons a later explicit "granted" may lift. The rest are final. */
const LIFTABLE: ReadonlySet<SuppressionReason> = new Set([
  "withdrawn",
  "bot_blocked",
  "opt_out_button",
]);

export const CHANNEL_FOR_CONSENT: Record<ConsentChannel, MarketingChannel> = {
  tg_bot: "tg_bot_message",
  email: "email",
  sms: "sms",
};

export const isConsentChannel = (v: unknown): v is ConsentChannel =>
  typeof v === "string" && (CONSENT_CHANNELS as readonly string[]).includes(v);

export async function recordConsent(input: {
  clientId: string;
  channel: ConsentChannel;
  action: ConsentAction;
  evidence: string;
  actor: MarketingActor;
  textVersion?: string;
}): Promise<void> {
  await ensureMarketingSchema();
  const evidence = input.evidence.trim().slice(0, 500);
  // Consent without proof is not consent: a typed cell or a guess never counts.
  if (input.action === "granted" && evidence.length < 3)
    throw new Error("CONSENT_EVIDENCE_REQUIRED");
  const s = sql();
  const [c] = await s<{ id: string }[]>`SELECT id FROM clients WHERE id = ${input.clientId}`;
  if (!c) throw new Error("CLIENT_NOT_FOUND");
  await s.begin(async (tx) => {
    await tx`
      INSERT INTO mkt_consent_events
        (client_id, subject_hash, channel, action, text_version, evidence, actor)
      VALUES (${c.id}, ${subjectHash(c.id)}, ${input.channel}, ${input.action},
        ${input.textVersion ?? CONSENT_TEXT_VERSION}, ${evidence || "-"}, ${input.actor.name})`;
    await mktAudit(
      {
        actor: input.actor,
        action: `consent_${input.action}`,
        entity: "client",
        entityId: c.id,
        reason: input.channel,
        after: { channel: input.channel, action: input.action },
      },
      tx,
    );
  });
}

export type ConsentState = { action: ConsentAction | null; at: Date | null };

export async function consentState(
  clientId: string,
  channel: ConsentChannel,
): Promise<ConsentState> {
  await ensureMarketingSchema();
  const [r] = await sql()<{ action: ConsentAction; created_at: Date }[]>`
    SELECT action, created_at FROM mkt_consent_events
    WHERE subject_hash = ${subjectHash(clientId)} AND channel = ${channel}
    ORDER BY created_at DESC, id DESC LIMIT 1`;
  return { action: r?.action ?? null, at: r ? new Date(r.created_at) : null };
}

type IdentRow = { tg_user_id: string | null; phones: string[]; emails: string[] };

/** Every identifier hash a client card carries (Telegram ID, phones, e-mails). */
export function clientIdentityHashes(
  c: IdentRow,
): { kind: "tg_user_id" | "phone" | "email"; hash: Buffer }[] {
  const out: { kind: "tg_user_id" | "phone" | "email"; hash: Buffer }[] = [];
  const add = (kind: "tg_user_id" | "phone" | "email", v: string | null) => {
    const h = v ? identityHash(kind, v) : null;
    if (h && !out.some((o) => o.kind === kind && o.hash.equals(h))) out.push({ kind, hash: h });
  };
  add("tg_user_id", c.tg_user_id);
  for (const p of c.phones ?? []) add("phone", p);
  for (const e of c.emails ?? []) add("email", e);
  return out;
}

export async function suppressHashes(
  hashes: { kind: "tg_user_id" | "phone" | "email"; hash: Buffer }[],
  reason: SuppressionReason,
  /** When it happened (a bot block's own time); defaults to now. */
  at?: Date,
): Promise<number> {
  if (!hashes.length) return 0;
  await ensureMarketingSchema();
  const s = sql();
  const when = at ?? new Date();
  let added = 0;
  for (const h of hashes) {
    // A final reason replaces a liftable one; never the other way round. A
    // liftable reason that happened again later (blocked the bot, came back
    // and opted in, blocked again) moves its date forward, so the newer
    // event wins over the opt-in in between.
    const rows = await s`
      INSERT INTO mkt_suppression (kind, value_hash, reason, created_at)
      VALUES (${h.kind}, ${h.hash}, ${reason}, ${when})
      ON CONFLICT (kind, value_hash) DO UPDATE SET reason = EXCLUDED.reason,
        created_at = GREATEST(mkt_suppression.created_at, EXCLUDED.created_at)
        WHERE mkt_suppression.reason = ANY(${[...LIFTABLE]}::text[])
          AND (NOT (EXCLUDED.reason = ANY(${[...LIFTABLE]}::text[]))
            OR EXCLUDED.created_at > mkt_suppression.created_at)
      RETURNING kind`;
    added += rows.length;
  }
  return added;
}

/** Put every identifier of a client on the global stop list. */
export async function suppressClient(
  clientId: string,
  reason: SuppressionReason,
  actor: MarketingActor,
): Promise<number> {
  await ensureMarketingSchema();
  const [c] = await sql()<IdentRow[]>`
    SELECT tg_user_id::text, phones, emails FROM clients WHERE id = ${clientId}`;
  if (!c) throw new Error("CLIENT_NOT_FOUND");
  const n = await suppressHashes(clientIdentityHashes(c), reason);
  await mktAudit({ actor, action: "suppress", entity: "client", entityId: clientId, reason });
  return n;
}

export type SuppressionHit = { reason: SuppressionReason; at: Date };

export async function suppressionFor(clientId: string): Promise<SuppressionHit[]> {
  await ensureMarketingSchema();
  const [c] = await sql()<IdentRow[]>`
    SELECT tg_user_id::text, phones, emails FROM clients WHERE id = ${clientId}`;
  if (!c) return [];
  const hashes = clientIdentityHashes(c);
  if (!hashes.length) return [];
  const rows = await sql()<{ reason: SuppressionReason; created_at: Date }[]>`
    SELECT reason, created_at FROM mkt_suppression
    WHERE (kind, value_hash) IN (
      SELECT k, decode(h, 'hex')
      FROM unnest(${hashes.map((h) => h.kind)}::text[],
        ${hashes.map((h) => h.hash.toString("hex"))}::text[]) AS t(k, h))`;
  return rows.map((r) => ({ reason: r.reason, at: new Date(r.created_at) }));
}

export type ContactVerdict = { ok: true } | { ok: false; reason: string };

/** Pure decision, so the rules are tested without a database. */
export function contactVerdict(input: {
  consent: ConsentState;
  suppression: SuppressionHit[];
  policy: ChannelPolicy | null;
  channel: ConsentChannel;
  country: string;
  sourceStatus: "approved" | "quarantined" | "forbidden" | null;
}): ContactVerdict {
  const p = policyVerdict(CHANNEL_FOR_CONSENT[input.channel], input.country, input.policy);
  if (!p.ok) return p;
  if (input.sourceStatus !== "approved") {
    return { ok: false, reason: "Источник клиента не одобрен (карантин)" };
  }
  if (input.consent.action !== "granted" || !input.consent.at) {
    return { ok: false, reason: "Нет согласия на рекламу по этому каналу" };
  }
  for (const hit of input.suppression) {
    if (!LIFTABLE.has(hit.reason)) return { ok: false, reason: `В стоп-листе: ${hit.reason}` };
    if (hit.at.getTime() >= input.consent.at.getTime()) {
      return { ok: false, reason: `В стоп-листе: ${hit.reason}` };
    }
  }
  return { ok: true };
}

/**
 * The single gate for any future marketing message. Deny is the default:
 * consent, stop list, approved source and the channel rule must all agree.
 */
export async function canContact(
  clientId: string,
  channel: ConsentChannel,
  country: string,
): Promise<ContactVerdict> {
  await ensureMarketingSchema();
  const s = sql();
  const [policy] = await s<ChannelPolicy[]>`
    SELECT * FROM mkt_channel_policies
    WHERE channel = ${CHANNEL_FOR_CONSENT[channel]} AND country = ${country}`;
  const [src] = await s<{ status: "approved" | "quarantined" | "forbidden" }[]>`
    SELECT s.status FROM mkt_source_touches t JOIN mkt_sources s ON s.id = t.source_id
    WHERE t.client_id = ${clientId} ORDER BY t.touched_at ASC, t.id ASC LIMIT 1`;
  return contactVerdict({
    consent: await consentState(clientId, channel),
    suppression: await suppressionFor(clientId),
    policy: policy ?? null,
    channel,
    country,
    sourceStatus: src?.status ?? null,
  });
}

/**
 * Before a guest's data is erased at their request (or by the owner), keep
 * their identifier hashes on the stop list so they are never written to or
 * re-imported again. Best effort; skipped until encryption keys exist.
 * Not used by the inactivity sweep: that is housekeeping, not a request.
 */
export async function suppressBeforeErase(clientId: string, actor: MarketingActor): Promise<void> {
  const { piiKeysReady } = await import("./pii");
  if (!piiKeysReady()) return;
  try {
    await suppressClient(clientId, "erased", actor);
  } catch (e) {
    console.error("[marketing] stop list before erase failed:", e);
  }
}

export const NEWS_CONSENT_TEXT_VERSION = "me-notify-news-2026-10";

/** The Mini App switch «Присылать новости и приглашения». Best effort. */
export async function recordNewsConsent(clientId: string, on: boolean): Promise<void> {
  const { piiKeysReady } = await import("./pii");
  if (!piiKeysReady()) return;
  try {
    await recordConsent({
      clientId,
      channel: "tg_bot",
      action: on ? "granted" : "withdrawn",
      // The guest's Telegram ID stays out of the log: it outlives an erasure
      // (kept for years as proof), and the subject hash already says who.
      evidence: `Mini App, мой профиль: переключатель «Присылать новости и приглашения» ${on ? "включён" : "выключен"} (подписанный вход Telegram)`,
      actor: { id: null, name: "клиент" },
      textVersion: NEWS_CONSENT_TEXT_VERSION,
    });
  } catch (e) {
    console.error("[marketing] news consent failed:", e);
  }
}
