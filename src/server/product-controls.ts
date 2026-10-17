import crypto from "node:crypto";
import { dbAvailable, ensureSchema, sql } from "./db";
import {
  compareRequestDuplicates,
  type DuplicateRequest,
  type DuplicateDecision,
} from "@/lib/product-controls";

export const CONTINUITY_PASS_TTL_MS = 10 * 60 * 1000;

let schemaReady: Promise<void> | null = null;

function requireDatabase(): void {
  if (!dbAvailable()) throw new Error("NO_DB");
}

export function ensureProductControlsSchema(): Promise<void> {
  requireDatabase();
  schemaReady ??= (async () => {
    await ensureSchema();
    await sql()`
      CREATE TABLE IF NOT EXISTS continuity_passes (
        token_hash TEXT PRIMARY KEY,
        actor_tg_id BIGINT NOT NULL,
        resource_id UUID NOT NULL,
        expires_at TIMESTAMPTZ NOT NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now()
      )
    `;
    await sql()`;
      CREATE INDEX IF NOT EXISTS idx_continuity_passes_expiry
      ON continuity_passes(expires_at)
    `;
  })().catch((error) => {
    schemaReady = null;
    throw error;
  });
  return schemaReady;
}

function hashPass(token: string): string {
  return crypto.createHash("sha256").update(token, "utf8").digest("hex");
}

export type ContinuityPass = {
  token: string;
  resourceId: string;
  expiresAt: string;
};

/** Issue a short-lived, one-use handoff without putting request data in a URL. */
export async function issueContinuityPass(
  actorTgId: number,
  resourceId: string,
  now = Date.now(),
): Promise<ContinuityPass> {
  requireDatabase();
  await ensureProductControlsSchema();
  const token = crypto.randomBytes(32).toString("base64url");
  const expiresAt = new Date(now + CONTINUITY_PASS_TTL_MS).toISOString();
  await sql()`
    DELETE FROM continuity_passes
    WHERE actor_tg_id = ${actorTgId} OR expires_at <= now()
  `;
  await sql()`
    INSERT INTO continuity_passes (token_hash, actor_tg_id, resource_id, expires_at)
    VALUES (${hashPass(token)}, ${actorTgId}, ${resourceId}, ${expiresAt})
  `;
  return { token, resourceId, expiresAt };
}

/** Consume atomically; replayed or cross-account tokens are indistinguishable. */
export async function consumeContinuityPass(
  actorTgId: number,
  token: string,
  now = Date.now(),
): Promise<{ resourceId: string; expiresAt: string } | null> {
  requireDatabase();
  if (!/^[A-Za-z0-9_-]{32,128}$/.test(token)) return null;
  await ensureProductControlsSchema();
  const [row] = await sql()<{ resource_id: string; expires_at: Date | string }[]>`
    DELETE FROM continuity_passes
    WHERE token_hash = ${hashPass(token)}
      AND actor_tg_id = ${actorTgId}
      AND expires_at > ${new Date(now)}
    RETURNING resource_id, expires_at
  `;
  return row
    ? { resourceId: row.resource_id, expiresAt: new Date(row.expires_at).toISOString() }
    : null;
}

type LeadRow = {
  id: string;
  profile_id: string | null;
  profile_name: string | null;
  city: string;
  date: string | null;
  duration: string | null;
  language: string | null;
  created_at: Date | string;
};

export type DuplicateRequestInput = Omit<DuplicateRequest, "actorKey" | "createdAt">;

/**
 * Compare against a user's active recent leads only. The response exposes no
 * contact, name, Telegram id, or internal lead id; it is a resume hint.
 */
export async function findDuplicateRequests(
  actorTgId: number,
  incoming: DuplicateRequestInput,
): Promise<DuplicateDecision[]> {
  requireDatabase();
  await ensureSchema();
  const rows = await sql()<LeadRow[]>`
    SELECT id::text, profile_id::text, profile_name, city, date, duration, language, created_at
    FROM leads
    WHERE tg_user_id = ${actorTgId}
      AND status <> 'closed'
      AND created_at >= now() - interval '24 hours'
    ORDER BY created_at DESC
    LIMIT 20
  `;
  const current: DuplicateRequest = {
    ...incoming,
    actorKey: String(actorTgId),
    createdAt: new Date(),
  };
  return rows
    .map((row) =>
      compareRequestDuplicates(
        {
          actorKey: String(actorTgId),
          profileId: row.profile_id,
          city: row.city,
          date: row.date,
          duration: row.duration,
          language: row.language,
          createdAt: row.created_at,
        },
        current,
      ),
    )
    .filter((decision) => decision.likelyDuplicate);
}
