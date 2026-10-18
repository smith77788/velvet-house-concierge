import { dbAvailable, lockSql } from "./db";

/** A bounded, stable key for a process-wide scheduled job. */
export function normalizeJobKey(raw: string): string | null {
  const value = raw.trim();
  if (!value || value.length > 120 || !/^[a-z0-9][a-z0-9:_-]*$/i.test(value)) return null;
  return value;
}

export type DistributedJobResult<T> = { acquired: true; value: T } | { acquired: false };

/**
 * Run one scheduled pass only on the instance that acquired the lock.
 *
 * The lock is transaction-scoped, so a crashed process releases it without a
 * cleanup timer. Returning false when the database is unavailable is
 * deliberate: a distributed guarantee must never silently become a local
 * best-effort guarantee.
 */
export async function withDistributedJobLock<T>(
  rawKey: string,
  job: () => Promise<T>,
): Promise<DistributedJobResult<T>> {
  const key = normalizeJobKey(rawKey);
  if (!key || !dbAvailable()) return { acquired: false };

  // The lock lives on its own pool (see lockSql) so a long job holding it
  // never starves the queries it runs through sql().
  return lockSql().begin(async (tx) => {
    const [row] = await tx<{ acquired: boolean }[]>`
      SELECT pg_try_advisory_xact_lock(hashtextextended(${key}, 173)) AS acquired`;
    if (!row?.acquired) return { acquired: false };
    return { acquired: true, value: await job() };
  });
}
