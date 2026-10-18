import crypto from "node:crypto";
import type postgres from "postgres";
import { sql } from "../db";

// Every change the marketing module makes is written here. The table refuses
// UPDATE and DELETE (trigger in schema.ts); states are stored as hashes, so
// the log proves what changed without copying contacts into it.

export type MarketingActor = { id?: number | null; name: string };

type Db = postgres.Sql | postgres.TransactionSql;

export function stateHash(value: unknown): string | null {
  if (value === undefined || value === null) return null;
  const canon = JSON.stringify(value, (_k, v) =>
    v && typeof v === "object" && !Array.isArray(v) && !Buffer.isBuffer(v)
      ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => a.localeCompare(b)))
      : v,
  );
  return crypto.createHash("sha256").update(canon).digest("hex").slice(0, 32);
}

export async function mktAudit(
  entry: {
    actor: MarketingActor;
    action: string;
    entity: string;
    entityId?: string | null;
    reason?: string;
    before?: unknown;
    after?: unknown;
  },
  db: Db = sql(),
): Promise<void> {
  await db`
    INSERT INTO mkt_audit (actor_id, actor, action, entity, entity_id, reason, before_hash, after_hash)
    VALUES (${entry.actor.id ?? null}, ${entry.actor.name.slice(0, 120) || "system"},
      ${entry.action}, ${entry.entity}, ${entry.entityId ?? null},
      ${(entry.reason ?? "").slice(0, 500)}, ${stateHash(entry.before)}, ${stateHash(entry.after)})`;
}

export const SYSTEM_ACTOR: MarketingActor = { id: null, name: "system" };
