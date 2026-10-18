import { sql } from "../db";
import { ensureMarketingSchema } from "./schema";

// CAC and margin per campaign (or per source when a link has no campaign).
// Reads only mkt_* tables and the mkt_v_* views: no notes, messages, request
// text or what a guest looked at. Money is kept per currency; nothing is
// converted, so a mixed-currency row shows each currency separately.
//
// CAC = campaign spend / new paying clients, where a new paying client is one
// whose first conversion (completed booking or paid access) is attributed to
// the campaign by first touch. Margin = agency revenue entered for those
// bookings + paid access − spend; bookings without entered revenue are
// counted in `missingRevenue`, never guessed.

export type Money = Record<string, number>;

export type ReportRow = {
  key: string;
  campaignId: string | null;
  campaign: string | null;
  source: string | null;
  sourceStatus: string | null;
  channel: string | null;
  country: string | null;
  people: number | null;
  newPaying: number | null;
  bookings: number;
  accessPayments: number;
  spend: Money;
  bookingGross: Money;
  agencyRevenue: Money;
  accessRevenue: Money;
  cac: Money;
  margin: Money;
  missingRevenue: number;
};

/** Below this many people, a manager sees "<5" instead of the exact number. */
export const MIN_CELL = 5;

const add = (m: Money, cur: string | null, v: number | string | null) => {
  if (!cur || v == null) return;
  m[cur] = (m[cur] ?? 0) + Number(v);
};

export function cacOf(spend: Money, newPaying: number): Money {
  const out: Money = {};
  if (newPaying <= 0) return out;
  for (const [cur, v] of Object.entries(spend)) out[cur] = Math.round(v / newPaying);
  return out;
}

export function marginOf(spend: Money, agency: Money, access: Money): Money {
  const out: Money = {};
  for (const cur of new Set([
    ...Object.keys(spend),
    ...Object.keys(agency),
    ...Object.keys(access),
  ])) {
    out[cur] = (agency[cur] ?? 0) + (access[cur] ?? 0) - (spend[cur] ?? 0);
  }
  return out;
}

export const hideSmall = (n: number, exact: boolean): number | null =>
  exact || n === 0 || n >= MIN_CELL ? n : null;

export async function campaignReport(opts: { exact: boolean }): Promise<ReportRow[]> {
  await ensureMarketingSchema();
  const s = sql();
  const [firstTouches, attrs, spend] = await Promise.all([
    s<{ campaign_id: string | null; source_id: string }[]>`
      SELECT DISTINCT ON (client_id) client_id, campaign_id, source_id FROM mkt_source_touches
      ORDER BY client_id, touched_at ASC, id ASC`,
    s<
      {
        kind: "booking" | "access_payment";
        ref_id: string;
        client_id: string | null;
        campaign_id: string | null;
        source_id: string | null;
        gross_minor: string | null;
        currency: string | null;
        first_conversion: boolean;
        revenue: string | null;
        revenue_currency: string | null;
      }[]
    >`
      SELECT a.kind, a.ref_id, a.client_id, a.campaign_id, a.source_id, a.gross_minor, a.currency,
        a.completed_at = min(a.completed_at) OVER (PARTITION BY a.client_id) AS first_conversion,
        f.agency_revenue_minor AS revenue, f.currency AS revenue_currency
      FROM mkt_booking_attributions a
      LEFT JOIN mkt_booking_financials f ON a.kind = 'booking' AND f.lead_id::text = a.ref_id
      WHERE a.model = 'first_touch'`,
    s<{ campaign_id: string; currency: string; total: string }[]>`
      SELECT campaign_id, currency, SUM(amount_minor) AS total
      FROM mkt_campaign_costs GROUP BY campaign_id, currency`,
  ]);
  const [campaigns, sources] = await Promise.all([
    s<
      {
        id: string;
        code: string;
        name: string;
        channel: string;
        country: string;
        source_id: string | null;
      }[]
    >`
      SELECT id, code, name, channel, country, source_id FROM mkt_campaigns`,
    s<{ id: string; code: string; status: string }[]>`SELECT id, code, status FROM mkt_sources`,
  ]);
  const camp = new Map(campaigns.map((c) => [c.id, c]));
  const src = new Map(sources.map((x) => [x.id, x]));

  type Acc = Omit<ReportRow, "cac" | "margin" | "people" | "newPaying"> & {
    peopleN: number;
    paying: Set<string>;
  };
  const rows = new Map<string, Acc>();
  const row = (campaignId: string | null, sourceId: string | null): Acc => {
    const key = campaignId ?? `src:${sourceId ?? "none"}`;
    let r = rows.get(key);
    if (!r) {
      const c = campaignId ? camp.get(campaignId) : undefined;
      const sid = c?.source_id ?? sourceId;
      const sr = sid ? src.get(sid) : undefined;
      r = {
        key,
        campaignId,
        campaign: c ? `${c.name} (${c.code})` : null,
        source: sr?.code ?? null,
        sourceStatus: sr?.status ?? null,
        channel: c?.channel ?? null,
        country: c?.country ?? null,
        peopleN: 0,
        paying: new Set(),
        bookings: 0,
        accessPayments: 0,
        spend: {},
        bookingGross: {},
        agencyRevenue: {},
        accessRevenue: {},
        missingRevenue: 0,
      };
      rows.set(key, r);
    }
    return r;
  };
  for (const c of campaigns) row(c.id, c.source_id);
  for (const p of firstTouches) row(p.campaign_id, p.source_id).peopleN++;
  for (const a of attrs) {
    const r = row(a.campaign_id, a.source_id);
    if (a.first_conversion && a.client_id) r.paying.add(a.client_id);
    if (a.kind === "booking") {
      r.bookings++;
      add(r.bookingGross, a.currency, a.gross_minor);
      if (a.revenue == null) r.missingRevenue++;
      else add(r.agencyRevenue, a.revenue_currency, a.revenue);
    } else {
      r.accessPayments++;
      add(r.accessRevenue, a.currency, a.gross_minor);
    }
  }
  for (const sp of spend) add(row(sp.campaign_id, null).spend, sp.currency, sp.total);

  return [...rows.values()]
    .map(({ peopleN, paying, ...r }) => ({
      ...r,
      people: hideSmall(peopleN, opts.exact),
      newPaying: hideSmall(paying.size, opts.exact),
      cac: cacOf(r.spend, paying.size),
      margin: marginOf(r.spend, r.agencyRevenue, r.accessRevenue),
    }))
    .sort(
      (a, b) =>
        Number(!!b.campaignId) - Number(!!a.campaignId) ||
        b.bookings + b.accessPayments - (a.bookings + a.accessPayments) ||
        (b.people ?? 0) - (a.people ?? 0),
    );
}

export type BookingWithoutRevenue = {
  leadId: string;
  city: string;
  completedAt: string;
  gross: number | null;
  currency: string | null;
  campaign: string | null;
};

/** Completed bookings still waiting for the owner to enter the agency's revenue. */
export async function bookingsWithoutRevenue(limit = 30): Promise<BookingWithoutRevenue[]> {
  await ensureMarketingSchema();
  const rows = await sql()<
    {
      ref_id: string;
      city: string | null;
      completed_at: Date;
      gross_minor: string | null;
      currency: string | null;
      campaign: string | null;
    }[]
  >`
    SELECT a.ref_id, b.city, a.completed_at, a.gross_minor, a.currency, c.code AS campaign
    FROM mkt_booking_attributions a
    JOIN mkt_v_bookings b ON b.lead_id::text = a.ref_id
    LEFT JOIN mkt_campaigns c ON c.id = a.campaign_id
    WHERE a.kind = 'booking' AND a.model = 'first_touch'
      AND NOT EXISTS (SELECT 1 FROM mkt_booking_financials f WHERE f.lead_id::text = a.ref_id)
    ORDER BY a.completed_at DESC LIMIT ${Math.max(1, Math.min(100, limit))}`;
  return rows.map((r) => ({
    leadId: r.ref_id,
    city: r.city ?? "",
    completedAt: new Date(r.completed_at).toISOString(),
    gross: r.gross_minor == null ? null : Number(r.gross_minor),
    currency: r.currency,
    campaign: r.campaign,
  }));
}
