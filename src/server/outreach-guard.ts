import { sql } from "./db";

// One check before the bot writes to a guest on its own initiative (welcome
// series, unfinished-request note, new-profile alerts): the bot never writes
// to someone the marketing stop list (mkt_suppression) marks as possibly under
// 18, matched by their Telegram ID, phones and e-mails. Other stop-list
// reasons are not applied here, by the owner's decision; the bot's own
// opt-outs ("Не присылать", /news off, a blocked bot) are still checked by
// each feature.
//
// No list (module never set up, no PII keys) means nothing to check.

const BLOCKING = new Set(["minor_suspected"]);

export type OutreachKind = "unsolicited" | "requested";

export function blockedBy(hits: { reason: string; at: Date }[]): boolean {
  return hits.some((h) => BLOCKING.has(h.reason));
}

export async function outreachBlocked(
  userId: number,
  // Kept so callers say what kind of message it is; the rule is the same.
  _kind: OutreachKind,
  _requestedAt?: Date | null,
): Promise<boolean> {
  const { identityHash, piiKeysReady } = await import("./marketing/pii");
  if (!piiKeysReady()) return false;
  const s = sql();
  const [t] = await s<{ t: string | null }[]>`SELECT to_regclass('mkt_suppression')::text AS t`;
  if (!t?.t) return false;
  const [c] = await s<{ phones: string[] | null; emails: string[] | null }[]>`
    SELECT phones, emails FROM clients WHERE tg_user_id = ${userId} LIMIT 1`;
  const pairs: [string, string][] = [];
  const add = (kind: "tg_user_id" | "phone" | "email", raw: string | number) => {
    const h = identityHash(kind, raw);
    if (h) pairs.push([kind, h.toString("hex")]);
  };
  add("tg_user_id", userId);
  for (const p of c?.phones ?? []) add("phone", p);
  for (const e of c?.emails ?? []) add("email", e);
  if (!pairs.length) return false;
  const rows = await s<{ reason: string; created_at: Date }[]>`
    SELECT reason, created_at FROM mkt_suppression
    WHERE (kind, value_hash) IN (
      SELECT k, decode(h, 'hex')
      FROM unnest(${pairs.map((p) => p[0])}::text[], ${pairs.map((p) => p[1])}::text[]) AS t(k, h))`;
  return blockedBy(rows.map((r) => ({ reason: r.reason, at: new Date(r.created_at) })));
}
