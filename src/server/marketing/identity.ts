import { getSettings, setSetting, sql } from "../db";
import { ensureMarketingSchema } from "./schema";
import { mktAudit, type MarketingActor } from "./audit";
import {
  encryptPii,
  identityHash,
  normalizeIdentity,
  piiKeyVersion,
  type IdentityKind,
} from "./pii";

// One client = one clients.id. mkt_identities lists every identifier a card
// carries, hashed for lookup and encrypted for reading back.
//
// Safe de-duplication: only a Telegram ID (it comes signed by Telegram) is a
// verified identifier. A phone, e-mail or @username typed into a form or a
// spreadsheet is not: when two cards share one, a merge *candidate* is queued
// for a manager. Nothing here merges or rewrites a client card.

const CURSOR_KEY = "mkt_identity_cursor";
const BATCH = 500;

type ClientIdRow = {
  id: string;
  tg_user_id: string | null;
  tg_username: string | null;
  phones: string[];
  emails: string[];
  touched: string;
};

export type IdentityEntry = {
  kind: IdentityKind;
  hash: Buffer;
  enc: Buffer | null;
  verified: boolean;
};

/** Identifiers of one card, deduplicated. Only the Telegram ID is verified. */
export function identitiesOf(c: Omit<ClientIdRow, "id" | "touched">): IdentityEntry[] {
  const out: IdentityEntry[] = [];
  const add = (kind: IdentityKind, raw: string | null, verified: boolean, encrypt: boolean) => {
    if (!raw) return;
    const hash = identityHash(kind, raw);
    if (!hash || out.some((o) => o.kind === kind && o.hash.equals(hash))) return;
    out.push({
      kind,
      hash,
      verified,
      enc: encrypt ? encryptPii(normalizeIdentity(kind, raw)!) : null,
    });
  };
  add("tg_user_id", c.tg_user_id, true, false);
  add("username", c.tg_username, false, false);
  for (const p of c.phones ?? []) add("phone", p, false, true);
  for (const e of c.emails ?? []) add("email", e, false, true);
  return out;
}

/** Bring mkt_identities in line with cards changed since the last run. */
export async function syncIdentities(): Promise<number> {
  await ensureMarketingSchema();
  const s = sql();
  // Keyset cursor "<timestamp>|<card id>", the timestamp as Postgres prints
  // it (microseconds). A millisecond cursor alone stalled for good once more
  // than one batch of cards shared a timestamp (a bulk edit of 500 cards).
  // Sent as text: a timestamptz parameter goes through a JS Date and loses
  // the microseconds again.
  const [cursorTs, cursorId] = parseCursor((await getSettings())[CURSOR_KEY]);
  const rows = await s<ClientIdRow[]>`
    SELECT id, tg_user_id::text, tg_username, phones, emails, touched::text AS touched
    FROM (
      SELECT *, GREATEST(created_at, updated_at, last_seen_at) AS touched FROM clients
    ) c
    WHERE (touched, id) > (${cursorTs}::text::timestamptz, ${cursorId}::uuid)
    ORDER BY touched ASC, id ASC LIMIT ${BATCH}`;
  for (const c of rows) {
    const ids = identitiesOf(c);
    await s.begin(async (tx) => {
      const keep = ids.map((i) => i.hash.toString("hex"));
      await tx`
        DELETE FROM mkt_identities WHERE client_id = ${c.id}
          AND NOT (encode(value_hash, 'hex') = ANY(${keep}::text[]))`;
      for (const i of ids) {
        await tx`
          INSERT INTO mkt_identities (client_id, kind, value_hash, value_enc, key_version, verified)
          VALUES (${c.id}, ${i.kind}, ${i.hash}, ${i.enc}, ${i.enc ? piiKeyVersion(i.enc) : 1}, ${i.verified})
          ON CONFLICT DO NOTHING`;
      }
    });
  }
  if (rows.length) {
    const last = rows[rows.length - 1];
    await setSetting(CURSOR_KEY, `${last.touched}|${last.id}`);
  }
  return rows.length;
}

const ZERO_ID = "00000000-0000-0000-0000-000000000000";

/** Read the stored cursor; an older timestamp-only value starts that instant. */
export function parseCursor(raw: string | undefined): [string, string] {
  const [ts, id] = (raw ?? "").split("|");
  // Postgres prints "2026-10-19 19:00:00.123456+00"; older cursors were ISO.
  const okTs =
    ts && /^\d{4}-\d{2}-\d{2}[ T][\d:.]+(?:Z|[+-]\d{2}(?::?\d{2})?)?$/.test(ts)
      ? ts
      : "1970-01-01T00:00:00Z";
  const okId = id && /^[0-9a-f-]{36}$/i.test(id) ? id : ZERO_ID;
  return [okTs, okId];
}

/** Queue a candidate for every pair of cards sharing an unverified identifier. */
export async function findMergeCandidates(): Promise<number> {
  await ensureMarketingSchema();
  const rows = await sql()`
    INSERT INTO mkt_merge_candidates (client_a, client_b, reason)
    SELECT DISTINCT LEAST(a.client_id, b.client_id), GREATEST(a.client_id, b.client_id), a.kind
    FROM mkt_identities a
    JOIN mkt_identities b
      ON b.kind = a.kind AND b.value_hash = a.value_hash AND b.client_id <> a.client_id
    WHERE a.kind IN ('phone', 'email', 'username')
    ON CONFLICT (client_a, client_b, reason) DO NOTHING
    RETURNING id`;
  return rows.length;
}

export type MergeCandidate = {
  id: string;
  reason: "phone" | "email" | "username";
  a: { id: string; name: string; last_seen_at: string };
  b: { id: string; name: string; last_seen_at: string };
  created_at: string;
};

export async function listMergeCandidates(limit = 50): Promise<MergeCandidate[]> {
  await ensureMarketingSchema();
  const rows = await sql()<
    {
      id: string;
      reason: MergeCandidate["reason"];
      a_id: string;
      a_name: string;
      a_seen: string;
      b_id: string;
      b_name: string;
      b_seen: string;
      created_at: string;
    }[]
  >`
    SELECT m.id, m.reason, m.created_at,
      a.id AS a_id, a.display_name AS a_name, a.last_seen_at AS a_seen,
      b.id AS b_id, b.display_name AS b_name, b.last_seen_at AS b_seen
    FROM mkt_merge_candidates m
    JOIN clients a ON a.id = m.client_a
    JOIN clients b ON b.id = m.client_b
    WHERE m.status = 'open'
    ORDER BY m.created_at DESC LIMIT ${Math.max(1, Math.min(200, limit))}`;
  return rows.map((r) => ({
    id: r.id,
    reason: r.reason,
    a: { id: r.a_id, name: r.a_name, last_seen_at: new Date(r.a_seen).toISOString() },
    b: { id: r.b_id, name: r.b_name, last_seen_at: new Date(r.b_seen).toISOString() },
    created_at: new Date(r.created_at).toISOString(),
  }));
}

/**
 * Record a manager's decision. "merged" means the cards were merged in the
 * CRM by hand (that tool keeps its own checks); "rejected" means different
 * people, and the pair is not offered again.
 */
export async function decideMergeCandidate(
  id: string,
  status: "merged" | "rejected",
  actor: MarketingActor,
): Promise<boolean> {
  await ensureMarketingSchema();
  const s = sql();
  return await s.begin(async (tx) => {
    const rows = await tx`
      UPDATE mkt_merge_candidates SET status = ${status}, decided_by = ${actor.name}, decided_at = now()
      WHERE id = ${id} AND status = 'open' RETURNING id`;
    if (!rows.length) return false;
    await mktAudit(
      { actor, action: `candidate_${status}`, entity: "merge_candidate", entityId: id },
      tx,
    );
    return true;
  });
}
