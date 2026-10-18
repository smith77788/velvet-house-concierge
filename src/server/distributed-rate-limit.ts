import crypto from "node:crypto";
import { dbAvailable, sql } from "./db";

export type DistributedRateLimitOptions = {
  windowMs: number;
  max: number;
};

let schemaReady: Promise<void> | null = null;
let lastCleanupAt = 0;

export function rateLimitBucketStart(now: number, windowMs: number): number {
  if (!Number.isFinite(now) || !Number.isFinite(windowMs) || windowMs <= 0) return 0;
  return Math.floor(now / windowMs) * windowMs;
}

/** Hash keys before persistence: IPs and Telegram IDs never enter the table. */
export function rateLimitStorageKey(namespace: string, key: string): string {
  return crypto.createHash("sha256").update(`${namespace}\u001f${key}`).digest("hex");
}

function ensureDistributedRateLimitSchema(): Promise<void> {
  schemaReady ??= (async () => {
    await sql()`
      CREATE TABLE IF NOT EXISTS app_rate_limits (
        key_hash TEXT NOT NULL,
        window_start TIMESTAMPTZ NOT NULL,
        hits INT NOT NULL,
        updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        PRIMARY KEY (key_hash, window_start)
      )
    `;
  })().catch((error) => {
    schemaReady = null;
    throw error;
  });
  return schemaReady;
}

async function cleanOldBuckets(now: number): Promise<void> {
  if (now - lastCleanupAt < 15 * 60_000) return;
  lastCleanupAt = now;
  await sql()`DELETE FROM app_rate_limits WHERE window_start < now() - interval '2 days'`;
}

/**
 * Atomically consume one hit across all app instances.
 *
 * A database outage falls back to the caller's local limiter. This preserves
 * availability while the in-process limiter still protects a single node.
 */
export async function allowDistributedRateLimit(
  namespace: string,
  key: string,
  options: DistributedRateLimitOptions,
): Promise<boolean> {
  if (!dbAvailable()) return true;
  if (
    !namespace.trim() ||
    !key.trim() ||
    !Number.isSafeInteger(options.windowMs) ||
    options.windowMs <= 0 ||
    !Number.isSafeInteger(options.max) ||
    options.max <= 0
  ) {
    return false;
  }
  const now = Date.now();
  const bucket = rateLimitBucketStart(now, options.windowMs);
  try {
    await ensureDistributedRateLimitSchema();
    const s = sql();
    const [row] = await s<{ hits: number }[]>`
      INSERT INTO app_rate_limits (key_hash, window_start, hits)
      VALUES (
        ${rateLimitStorageKey(namespace.slice(0, 80), key.slice(0, 200))},
        to_timestamp(${bucket / 1000}),
        1
      )
      ON CONFLICT (key_hash, window_start) DO UPDATE
      SET hits = app_rate_limits.hits + 1, updated_at = now()
      WHERE app_rate_limits.hits < ${options.max}
      RETURNING hits`;
    void cleanOldBuckets(now).catch((error) =>
      console.error("[rate-limit] cleanup failed:", error instanceof Error ? error.message : error),
    );
    return Boolean(row);
  } catch (error) {
    console.error("[rate-limit] distributed check unavailable:", error);
    return true;
  }
}
