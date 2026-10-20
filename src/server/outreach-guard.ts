import { sql } from "./db";

// One check before the bot writes to a guest on its own initiative (welcome
// series, unfinished-request note, new-profile alerts): the marketing stop
// list (mkt_suppression). It holds people who asked to be erased, complained,
// may be under 18, or came from a forbidden source, matched by their Telegram
// ID, phones and e-mails, so it also covers a guest whose card was recreated.
//
//   "unsolicited"  (welcome, follow-up): any entry on the list blocks.
//   "requested"    (/news the guest turned on): final reasons block; a
//                  liftable one (blocked the bot, "Не присылать", withdrew)
//                  blocks only if it is newer than their request.
//
// No list (module never set up, no PII keys) means nothing to honour here:
// the bot's own opt-outs are still checked by each feature.

const LIFTABLE = new Set(["withdrawn", "bot_blocked", "opt_out_button"]);

export type OutreachKind = "unsolicited" | "requested";

export function blockedBy(
  hits: { reason: string; at: Date }[],
  kind: OutreachKind,
  requestedAt?: Date | null,
): boolean {
  return hits.some(
    (h) =>
      kind === "unsolicited" ||
      !LIFTABLE.has(h.reason) ||
      !requestedAt ||
      h.at.getTime() > requestedAt.getTime(),
  );
}

export async function outreachBlocked(
  userId: number,
  kind: OutreachKind,
  requestedAt?: Date | null,
): Promise<boolean> {
  const { piiKeysReady } = await import("./marketing/pii");
  if (!piiKeysReady()) return false;
  const [c] = await sql()<{ phones: string[] | null; emails: string[] | null }[]>`
    SELECT phones, emails FROM clients WHERE tg_user_id = ${userId} LIMIT 1`;
  return identitiesBlocked(
    { tgUserId: userId, phones: c?.phones ?? [], emails: c?.emails ?? [] },
    kind,
    requestedAt,
  );
}

/** The same check for any set of identifiers (a card without Telegram too). */
export async function identitiesBlocked(
  who: { tgUserId?: number | null; phones?: string[] | null; emails?: string[] | null },
  kind: OutreachKind,
  requestedAt?: Date | null,
): Promise<boolean> {
  const { identityHash, piiKeysReady } = await import("./marketing/pii");
  if (!piiKeysReady()) return false;
  const s = sql();
  const [t] = await s<{ t: string | null }[]>`SELECT to_regclass('mkt_suppression')::text AS t`;
  if (!t?.t) return false;
  const pairs: [string, string][] = [];
  const add = (kind: "tg_user_id" | "phone" | "email", raw: string | number) => {
    const h = identityHash(kind, raw);
    if (h) pairs.push([kind, h.toString("hex")]);
  };
  if (who.tgUserId) add("tg_user_id", who.tgUserId);
  for (const p of who.phones ?? []) add("phone", p);
  for (const e of who.emails ?? []) add("email", e);
  if (!pairs.length) return false;
  const rows = await s<{ reason: string; created_at: Date }[]>`
    SELECT reason, created_at FROM mkt_suppression
    WHERE (kind, value_hash) IN (
      SELECT k, decode(h, 'hex')
      FROM unnest(${pairs.map((p) => p[0])}::text[], ${pairs.map((p) => p[1])}::text[]) AS t(k, h))`;
  return blockedBy(
    rows.map((r) => ({ reason: r.reason, at: new Date(r.created_at) })),
    kind,
    requestedAt,
  );
}
