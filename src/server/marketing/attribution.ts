import { sql } from "../db";
import { ensureMarketingSchema } from "./schema";

// Which source and campaign brought each completed booking and each paid
// catalogue access. Recomputed from the CRM by the hourly job; it only reads
// leads, request rooms, quotes and payments and never changes them.
//
// A booking is completed when its request was closed as "done" or its
// request room reached "completed". Two models are stored side by side:
//  - first_touch: the earliest touch ever (who acquired the guest; CAC);
//  - last_touch: the latest touch within 30 days before completion.
// Bookings older than 13 months are frozen (their touches may be purged).

export const LAST_TOUCH_WINDOW_DAYS = 30;
export const RECOMPUTE_MONTHS = 13;

/** "1 500 ₽", "25 USDT", "$40" → minor units and ISO currency (USDT counts as USD). */
export function parseAmount(raw: string | null): { minor: number; currency: string } | null {
  if (!raw) return null;
  const t = raw
    .replace(/\u00a0/g, " ")
    .trim()
    .toLowerCase();
  const num = /(\d[\d\s]*(?:[.,]\d{1,2})?)/.exec(t);
  if (!num) return null;
  const value = Number(num[1].replace(/\s/g, "").replace(",", "."));
  if (!Number.isFinite(value) || value <= 0 || value > 1e9) return null;
  let currency: string | null = null;
  if (/₽|руб|rub|\bр\.?(\s|$)/.test(t)) currency = "RUB";
  else if (/usdt|\$|usd|долл/.test(t)) currency = "USD";
  else if (/€|eur|евро/.test(t)) currency = "EUR";
  else if (/aed|дирх/.test(t)) currency = "AED";
  else if (/⭐|stars|звёзд|звезд|xtr/.test(t)) currency = "XTR";
  if (!currency) return null;
  return { minor: Math.round(value * (currency === "XTR" ? 1 : 100)), currency };
}

/** Rebuild attributions for the recompute window. Returns rows written. */
export async function recomputeAttributions(): Promise<number> {
  await ensureMarketingSchema();
  const s = sql();
  const [tables] = await s<{ rooms: string | null; quotes: string | null }[]>`
    SELECT to_regclass('request_rooms')::text AS rooms, to_regclass('quote_locks')::text AS quotes`;
  const since = s`now() - make_interval(months => ${RECOMPUTE_MONTHS})`;
  return await s.begin(async (tx) => {
    // Completed bookings: one row per request, with the paid quote's amount.
    await tx`
      CREATE TEMP TABLE mkt_done ON COMMIT DROP AS
      SELECT b.lead_id::text AS ref_id, b.client_id,
        COALESCE(b.closed_at, b.created_at) AS completed_at
      FROM mkt_v_bookings b
      WHERE b.completed AND b.client_id IS NOT NULL`;
    if (tables.rooms) {
      await tx`
        INSERT INTO mkt_done (ref_id, client_id, completed_at)
        SELECT r.lead_id::text, l.client_id, max(r.updated_at)
        FROM request_rooms r JOIN leads l ON l.id = r.lead_id
        WHERE r.state = 'completed' AND l.client_id IS NOT NULL
          AND NOT EXISTS (SELECT 1 FROM mkt_done d WHERE d.ref_id = r.lead_id::text)
        GROUP BY r.lead_id, l.client_id`;
    }
    await tx`DELETE FROM mkt_done WHERE completed_at < ${since}`;
    await tx`ALTER TABLE mkt_done ADD COLUMN gross_minor BIGINT, ADD COLUMN currency TEXT`;
    if (tables.rooms && tables.quotes) {
      await tx`
        UPDATE mkt_done d SET gross_minor = q.amount, currency = q.currency
        FROM (
          SELECT DISTINCT ON (r.lead_id) r.lead_id::text AS ref_id,
            (snap->>'amountMinor')::bigint AS amount, snap->>'currency' AS currency
          FROM quote_locks ql
          JOIN request_rooms r ON r.id = ql.room_id
          CROSS JOIN LATERAL (SELECT CASE WHEN jsonb_typeof(ql.snapshot) = 'string'
            THEN (ql.snapshot #>> '{}')::jsonb ELSE ql.snapshot END AS snap) x
          WHERE ql.state = 'paid'
          ORDER BY r.lead_id, ql.updated_at DESC
        ) q
        WHERE q.ref_id = d.ref_id AND q.amount > 0`;
    }
    // Paid catalogue access, same shape.
    const payments = await tx<
      {
        ref_id: string;
        client_id: string;
        paid_at: Date;
        gross_minor: string | null;
        currency: string | null;
        amount_text: string | null;
      }[]
    >`SELECT ref_id, client_id, paid_at, gross_minor, currency, amount_text
      FROM mkt_v_access_payments WHERE paid_at >= ${since}`;
    await tx`
      CREATE TEMP TABLE mkt_paid (ref_id TEXT, client_id UUID, completed_at TIMESTAMPTZ,
        gross_minor BIGINT, currency TEXT) ON COMMIT DROP`;
    for (const p of payments) {
      const parsed = p.gross_minor == null ? parseAmount(p.amount_text) : null;
      await tx`
        INSERT INTO mkt_paid VALUES (${p.ref_id}, ${p.client_id}, ${p.paid_at},
          ${p.gross_minor ?? parsed?.minor ?? null}, ${p.currency ?? parsed?.currency ?? null})`;
    }
    let written = 0;
    for (const [kind, table] of [
      ["booking", "mkt_done"],
      ["access_payment", "mkt_paid"],
    ] as const) {
      const rows = await tx`
        INSERT INTO mkt_booking_attributions
          (kind, ref_id, client_id, model, campaign_id, source_id, completed_at, gross_minor, currency, computed_at)
        SELECT ${kind}, d.ref_id, d.client_id, m.model, t.campaign_id, t.source_id,
          d.completed_at, d.gross_minor, d.currency, now()
        FROM ${tx(table)} d
        CROSS JOIN (VALUES ('first_touch'), ('last_touch')) AS m(model)
        LEFT JOIN LATERAL (
          SELECT t.campaign_id, t.source_id FROM mkt_source_touches t
          WHERE t.client_id = d.client_id AND t.touched_at <= d.completed_at
            AND (m.model = 'first_touch'
              OR t.touched_at >= d.completed_at - make_interval(days => ${LAST_TOUCH_WINDOW_DAYS}))
          ORDER BY
            CASE WHEN m.model = 'first_touch' THEN t.touched_at END ASC,
            t.touched_at DESC, t.id DESC
          LIMIT 1
        ) t ON true
        ON CONFLICT (kind, ref_id, model) DO UPDATE SET
          client_id = EXCLUDED.client_id, campaign_id = EXCLUDED.campaign_id,
          source_id = EXCLUDED.source_id, completed_at = EXCLUDED.completed_at,
          gross_minor = EXCLUDED.gross_minor, currency = EXCLUDED.currency, computed_at = now()
        RETURNING id`;
      written += rows.length;
      // A request reopened, deleted or refunded inside the window is no longer counted.
      await tx`
        DELETE FROM mkt_booking_attributions a
        WHERE a.kind = ${kind} AND a.completed_at >= ${since}
          AND NOT EXISTS (SELECT 1 FROM ${tx(table)} d WHERE d.ref_id = a.ref_id)`;
    }
    return written;
  });
}
