import crypto from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { freshDatabase } from "@/test-utils/fresh-db";

// Rows stored with JSON.stringify landed as JSON strings. The boot repair
// turns them back into objects, and quote snapshots keep a valid hash.

const BASE = process.env.TEST_DATABASE_URL;

describe.skipIf(!BASE)("string JSONB repair (real DB)", () => {
  let sql: typeof import("./db").sql;

  beforeAll(async () => {
    process.env.DATABASE_URL = await freshDatabase(BASE!, "jsonb_repair");
    ({ sql } = await import("./db"));
    const s = sql();
    await s`CREATE TABLE quote_locks (id UUID PRIMARY KEY, snapshot JSONB NOT NULL, snapshot_hash TEXT NOT NULL)`;
    await s`CREATE TABLE paid_entitlement_events (id SERIAL PRIMARY KEY, result JSONB NOT NULL)`;
    await s`CREATE TABLE crm_automation_jobs (id SERIAL PRIMARY KEY, payload JSONB NOT NULL)`;
  });

  afterAll(async () => {
    await sql().end();
  });

  it("repairs strings and rehashes only intact quote snapshots", async () => {
    const { repairStringJsonb } = await import("./jsonb-repair");
    const { ensureQuoteSnapshotIntegrity } = await import("./quote-lock");
    const s = sql();
    const snapshot = { validUntil: "2030-01-01T00:00:00.000Z", total: 100, currency: "USD" };
    const text = JSON.stringify(snapshot);
    const legacyHash = crypto.createHash("sha256").update(text).digest("hex");
    const intact = crypto.randomUUID();
    const tampered = crypto.randomUUID();
    await s`INSERT INTO quote_locks VALUES (${intact}, ${text}::jsonb, ${legacyHash})`;
    await s`INSERT INTO quote_locks VALUES (${tampered}, ${text}::jsonb, ${"0".repeat(64)})`;
    await s`INSERT INTO paid_entitlement_events (result) VALUES (${JSON.stringify({ ok: true })}::jsonb)`;
    await s`INSERT INTO paid_entitlement_events (result) VALUES (${s.json({ ok: false } as never)})`;
    await s`INSERT INTO crm_automation_jobs (payload) VALUES (${JSON.stringify({ minutes: 15 })}::jsonb)`;

    await repairStringJsonb();
    await repairStringJsonb();

    const quotes = await s<{ id: string; snapshot: unknown; snapshot_hash: string }[]>`
      SELECT id, snapshot, snapshot_hash FROM quote_locks`;
    const byId = new Map(quotes.map((q) => [q.id, q]));
    const good = byId.get(intact)!;
    expect(good.snapshot).toEqual(snapshot);
    expect(
      ensureQuoteSnapshotIntegrity({
        snapshot: good.snapshot as never,
        snapshotHash: good.snapshot_hash,
      }),
    ).toBe(true);
    const bad = byId.get(tampered)!;
    expect(
      ensureQuoteSnapshotIntegrity({
        snapshot: bad.snapshot as never,
        snapshotHash: bad.snapshot_hash,
      }),
    ).toBe(false);

    const results = await s<{ result: unknown }[]>`
      SELECT result FROM paid_entitlement_events ORDER BY id`;
    expect(results.map((r) => r.result)).toEqual([{ ok: true }, { ok: false }]);
    const [job] = await s<{ payload: unknown }[]>`SELECT payload FROM crm_automation_jobs`;
    expect(job.payload).toEqual({ minutes: 15 });
  });
});
