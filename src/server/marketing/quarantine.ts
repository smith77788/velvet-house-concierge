import { sql } from "../db";
import { ensureMarketingSchema } from "./schema";
import { mktAudit, type MarketingActor } from "./audit";
import { decryptPii, encryptPii, identityHash, piiKeyVersion } from "./pii";
import { suppressHashes } from "./consent";
import { ensureSource, sourceCodeOf } from "./sources";

// Imported contact lists never go straight into the client base. Each upload
// is a batch with a declared source and legal basis; its rows wait encrypted
// in quarantine until the owner approves or rejects the batch, and expire
// after 30 days. A list from a forbidden source (bought, scraped, a
// competitor's) is not stored at all: only its identifier hashes go on the
// stop list, so the same people cannot be brought in again that way.
// Consent dates and notes from a spreadsheet are not accepted: consent cannot
// be typed into a cell.

export type QuarantineRow = {
  name?: string;
  city?: string;
  phones?: string[];
  emails?: string[];
  tg_user_id?: string | number;
  username?: string;
};

export type BatchResult = {
  batchId: string;
  status: "quarantined" | "rejected";
  stored: number;
  suppressed: number;
};

function hashesOf(r: QuarantineRow) {
  const out: { kind: "tg_user_id" | "phone" | "email"; hash: Buffer }[] = [];
  const add = (kind: "tg_user_id" | "phone" | "email", v: string | number | undefined) => {
    const h = v === undefined ? null : identityHash(kind, v);
    if (h) out.push({ kind, hash: h });
  };
  add("tg_user_id", r.tg_user_id);
  for (const p of r.phones ?? []) add("phone", p);
  for (const e of r.emails ?? []) add("email", e);
  return out;
}

export async function createImportBatch(input: {
  source: string;
  basis: string;
  rows: QuarantineRow[];
  actor: MarketingActor;
}): Promise<BatchResult> {
  await ensureMarketingSchema();
  const code = sourceCodeOf(input.source);
  if (!code) throw new Error("BAD_SOURCE");
  const basis = input.basis.trim().slice(0, 500);
  if (basis.length < 3) throw new Error("BASIS_REQUIRED");
  const src = await ensureSource(code, "import");
  const rows = input.rows.slice(0, 20000);
  const s = sql();
  const forbidden = src.status === "forbidden";
  // Hash and encrypt every row before writing anything: a missing key or a
  // bad row then fails the upload whole, instead of leaving a half-filled
  // batch that could still be approved.
  const prepared = rows
    .map((r) => ({ hashes: hashesOf(r), row: r }))
    .filter((x) => x.hashes.length > 0)
    .map((x) => ({
      ...x,
      payload: forbidden
        ? null
        : encryptPii(
            JSON.stringify({
              name: x.row.name?.slice(0, 120),
              city: x.row.city?.slice(0, 80),
              phones: x.row.phones ?? [],
              emails: x.row.emails ?? [],
              tg_user_id: x.row.tg_user_id,
              username: x.row.username,
            }),
          ),
    }));
  let stored = 0;
  let suppressed = 0;
  const batch = await s.begin(async (tx) => {
    const [row] = await tx<{ id: string }[]>`
      INSERT INTO mkt_import_batches (source_id, declared_basis, status, rows_total, actor, decided_by, decided_at)
      VALUES (${src.id}, ${basis}, ${forbidden ? "rejected" : "quarantined"}, ${rows.length},
        ${input.actor.name}, ${forbidden ? "system" : null}, ${forbidden ? new Date() : null})
      RETURNING id`;
    if (!forbidden) {
      for (const { hashes, payload } of prepared) {
        const [hit] = await tx`
          SELECT 1 FROM mkt_suppression
          WHERE (kind, value_hash) IN (
            SELECT k, decode(h, 'hex')
            FROM unnest(${hashes.map((h) => h.kind)}::text[],
              ${hashes.map((h) => h.hash.toString("hex"))}::text[]) AS t(k, h))
          LIMIT 1`;
        if (hit) {
          suppressed++;
          continue;
        }
        await tx`
          INSERT INTO mkt_quarantine (batch_id, identity_hashes, payload_enc, key_version)
          VALUES (${row.id},
            ARRAY(SELECT decode(h, 'hex') FROM unnest(${hashes.map((h) => h.hash.toString("hex"))}::text[]) AS h),
            ${payload!}, ${piiKeyVersion(payload!)})`;
        stored++;
      }
    }
    return row;
  });
  if (forbidden) {
    for (const { hashes } of prepared) {
      await suppressHashes(hashes, "forbidden_source");
      suppressed++;
    }
  }
  await s`UPDATE mkt_import_batches SET rows_suppressed = ${suppressed} WHERE id = ${batch.id}`;
  await mktAudit({
    actor: input.actor,
    action: forbidden ? "import_rejected_forbidden" : "import_quarantined",
    entity: "import_batch",
    entityId: batch.id,
    reason: `${code}: ${rows.length} строк`,
  });
  return { batchId: batch.id, status: forbidden ? "rejected" : "quarantined", stored, suppressed };
}

/** Header of the table an approved batch is handed to the CRM import with. */
const PROMOTE_HEADER = [
  "Как обращаться",
  "Город",
  "Телефоны",
  "E-mail",
  "Telegram ID",
  "Username",
  "Источник",
];

type Payload = Omit<QuarantineRow, "tg_user_id"> & { tg_user_id?: string | number };

/**
 * Owner's decision. A rejected batch's rows are deleted at once. An approved
 * batch goes into the client base through the regular CRM import (which
 * skips stop-listed people again), tagged with the batch's source, and its
 * quarantine rows are deleted.
 */
export async function decideImportBatch(
  id: string,
  status: "approved" | "rejected",
  actor: MarketingActor,
): Promise<{ ok: boolean; created?: number; updated?: number; skipped?: number }> {
  await ensureMarketingSchema();
  const s = sql();
  const claimed = await s.begin(async (tx) => {
    const rows = await tx<{ id: string; source: string | null }[]>`
      UPDATE mkt_import_batches b SET status = ${status}, decided_by = ${actor.name}, decided_at = now()
      WHERE b.id = ${id} AND b.status = 'quarantined'
      RETURNING b.id, (SELECT code FROM mkt_sources WHERE id = b.source_id) AS source`;
    if (!rows.length) return null;
    if (status === "rejected") await tx`DELETE FROM mkt_quarantine WHERE batch_id = ${id}`;
    await mktAudit({ actor, action: `import_${status}`, entity: "import_batch", entityId: id }, tx);
    return rows[0];
  });
  if (!claimed) return { ok: false };
  if (status === "rejected") return { ok: true };

  let res: Awaited<ReturnType<typeof import("../crm").importClients>>;
  try {
    const stored = await s<{ id: string; payload_enc: Buffer }[]>`
      SELECT id, payload_enc FROM mkt_quarantine WHERE batch_id = ${id} ORDER BY id`;
    const table = stored.map(({ payload_enc }) => {
      const p = JSON.parse(decryptPii(payload_enc)) as Payload;
      return [
        p.name ?? "",
        p.city ?? "",
        (p.phones ?? []).join(", "),
        (p.emails ?? []).join(", "),
        p.tg_user_id != null ? String(p.tg_user_id) : "",
        p.username ?? "",
        claimed.source ?? "импорт",
      ];
    });
    const { importClients } = await import("../crm");
    res = await importClients(PROMOTE_HEADER, table, {
      dryRun: false,
      actor: `${actor.name} (карантин)`,
      untrusted: true,
    });
    await s`DELETE FROM mkt_quarantine WHERE batch_id = ${id}`;
  } catch (e) {
    // A failed promotion (a rotated key, a timeout mid-import) goes back to
    // quarantine: it can be approved again, and the expiry job still deletes
    // its rows. Left "approved", the contacts would be stored for ever.
    await s`UPDATE mkt_import_batches SET status = 'quarantined', decided_by = NULL, decided_at = NULL
      WHERE id = ${id} AND status = 'approved'`;
    throw e;
  }
  await mktAudit({
    actor,
    action: "import_promoted",
    entity: "import_batch",
    entityId: id,
    reason: `добавлено ${res.created}, обновлено ${res.updated}, пропущено ${res.errors.length}`,
  });
  return { ok: true, created: res.created, updated: res.updated, skipped: res.errors.length };
}

/** Undecided batches past their date expire and their rows are deleted. */
export async function expireImportBatches(): Promise<number> {
  await ensureMarketingSchema();
  return await sql().begin(async (tx) => {
    const rows = await tx<{ id: string }[]>`
      UPDATE mkt_import_batches SET status = 'expired', decided_by = 'system', decided_at = now()
      WHERE status = 'quarantined' AND expires_at <= now() RETURNING id`;
    if (rows.length) {
      await tx`DELETE FROM mkt_quarantine WHERE batch_id IN ${tx(rows.map((r) => r.id))}`;
    }
    return rows.length;
  });
}

export type BatchRow = {
  id: string;
  source: string | null;
  declared_basis: string;
  status: string;
  rows_total: number;
  rows_suppressed: number;
  stored: number;
  actor: string;
  expires_at: string;
  created_at: string;
};

export async function listImportBatches(limit = 30): Promise<BatchRow[]> {
  await ensureMarketingSchema();
  const rows = await sql()<BatchRow[]>`
    SELECT b.id, s.code AS source, b.declared_basis, b.status, b.rows_total, b.rows_suppressed,
      (SELECT COUNT(*)::int FROM mkt_quarantine q WHERE q.batch_id = b.id) AS stored,
      b.actor, b.expires_at, b.created_at
    FROM mkt_import_batches b LEFT JOIN mkt_sources s ON s.id = b.source_id
    ORDER BY b.created_at DESC LIMIT ${Math.max(1, Math.min(100, limit))}`;
  return rows.map((r) => ({
    ...r,
    expires_at: new Date(r.expires_at).toISOString(),
    created_at: new Date(r.created_at).toISOString(),
  }));
}
