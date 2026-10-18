import crypto from "node:crypto";
import { dbAvailable, sql } from "./db";
import { quoteSnapshotHash, type QuoteSnapshot } from "./quote-lock";

// These columns were written with JSON.stringify, which postgres.js stores as
// a JSON string, not an object. Readers then saw "nothing": paid entitlement
// replays came back broken, quotes failed their integrity check, saved
// concierge preferences and merge snapshots were ignored. Writes now use
// sql().json(); this turns the rows already stored back into objects.
const COLUMNS: [table: string, column: string][] = [
  ["quote_lock_events", "metadata"],
  ["paid_entitlement_events", "result"],
  ["concierge_memory_items", "value"],
  ["concierge_memory_audit", "metadata"],
  ["feature_flags", "audience"],
  ["intent_capsule_revisions", "payload"],
  ["case_work_events", "metadata"],
  ["profile_merge_records", "survivor_snapshot"],
  ["profile_merge_records", "source_snapshot"],
  ["profile_audit_events", "payload"],
  ["studio_profile_mutations", "locations"],
];

async function tableExists(table: string): Promise<boolean> {
  const [row] = await sql()<
    { found: boolean }[]
  >`SELECT to_regclass(${table}) IS NOT NULL AS found`;
  return Boolean(row?.found);
}

/** Quote snapshots are hashed, so they need the hash moved along with them. */
async function repairQuoteSnapshots(): Promise<void> {
  if (!(await tableExists("quote_locks"))) return;
  const s = sql();
  const rows = await s<{ id: string; snapshot: string; snapshot_hash: string }[]>`
    SELECT id, snapshot #>> '{}' AS snapshot, snapshot_hash
    FROM quote_locks WHERE jsonb_typeof(snapshot) = 'string'`;
  for (const row of rows) {
    let snapshot: QuoteSnapshot;
    try {
      snapshot = JSON.parse(row.snapshot) as QuoteSnapshot;
    } catch {
      continue;
    }
    // The old hash was taken over exactly this string. Only a row that still
    // matches it gets a new hash; anything else keeps failing the check.
    const intact =
      crypto.createHash("sha256").update(row.snapshot).digest("hex") === row.snapshot_hash;
    await s`
      UPDATE quote_locks
      SET snapshot = ${s.json(snapshot as never)},
          snapshot_hash = ${intact ? quoteSnapshotHash(snapshot) : row.snapshot_hash}
      WHERE id = ${row.id} AND jsonb_typeof(snapshot) = 'string'`;
  }
}

export async function repairStringJsonb(): Promise<void> {
  if (!dbAvailable()) return;
  let failure: unknown = null;
  await repairQuoteSnapshots().catch((e) => (failure ??= e));
  for (const [table, column] of COLUMNS) {
    try {
      if (!(await tableExists(table))) continue;
      // Only strings that hold an object or array.
      await sql().unsafe(
        `UPDATE ${table} SET ${column} = (${column} #>> '{}')::jsonb
         WHERE jsonb_typeof(${column}) = 'string'
           AND left(${column} #>> '{}', 1) IN ('{', '[')`,
      );
    } catch (e) {
      failure ??= e;
    }
  }
  if (failure) throw failure;
}
