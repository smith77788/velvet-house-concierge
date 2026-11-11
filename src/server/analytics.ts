import { EVENT_KINDS, type EventKind } from "@/lib/analytics-kinds";
import { buildGrid, emptyGrid, type DemandGrid, type HourResponse } from "@/lib/demand-heatmap";
import { dbAvailable, ensureSchema, sql } from "./db";

// Owner analytics: a small first-party event log plus the leads table.
// Privacy by design: no IP, no Telegram id, no cookies. A visit is identified
// only by a random id the browser keeps for the tab session, so the owner sees
// how guests move from a profile to a request without tracking anyone.

export { EVENT_KINDS, type EventKind };

export const FUNNEL_EVENT_KINDS = [
  "paywall_view",
  "access_request",
  "payment_started",
  "payment_approved",
  "catalogue_view",
] as const satisfies readonly EventKind[];
export type FunnelEventKind = (typeof FUNNEL_EVENT_KINDS)[number];

export type FunnelMetrics = Record<FunnelEventKind, number>;

export const ANALYTICS_LATENCY_BUCKETS_MS = [50, 100, 250, 500, 1000, 2500, 5000] as const;
export type AnalyticsHealth = {
  available: boolean;
  eventsAccepted: number;
  eventsRejected: number;
  recordFailures: number;
  latency: { count: number; totalMs: number; maxMs: number; buckets: number[] };
  lastEventAt: string | null;
};

export type TrackedEvent = {
  kind: EventKind;
  visit: string;
  profileId?: string | null;
  citySlug?: string | null;
  source: "web" | "tg";
};

const SAFE_VISIT_ID = /^[a-z0-9]{8,32}$/;
const SAFE_PROFILE_ID = /^(?:[0-9a-f]{8}-[0-9a-f-]{27,36}|p[0-9a-z_-]{1,31})$/i;
const SAFE_CITY_SLUG = /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/;

const healthState: Omit<AnalyticsHealth, "available"> = {
  eventsAccepted: 0,
  eventsRejected: 0,
  recordFailures: 0,
  latency: {
    count: 0,
    totalMs: 0,
    maxMs: 0,
    buckets: Array(ANALYTICS_LATENCY_BUCKETS_MS.length + 1).fill(0),
  },
  lastEventAt: null,
};

export function analyticsLatencyBucket(elapsedMs: number): number {
  const elapsed = Math.max(0, Math.round(elapsedMs));
  const bucket = ANALYTICS_LATENCY_BUCKETS_MS.findIndex((limit) => elapsed <= limit);
  return bucket === -1 ? ANALYTICS_LATENCY_BUCKETS_MS.length : bucket;
}

function observeEvent(elapsedMs: number, outcome: "accepted" | "failure"): void {
  const elapsed = Math.max(0, Math.round(elapsedMs));
  healthState.latency.count++;
  healthState.latency.totalMs += elapsed;
  healthState.latency.maxMs = Math.max(healthState.latency.maxMs, elapsed);
  healthState.latency.buckets[analyticsLatencyBucket(elapsed)]++;
  healthState.lastEventAt = new Date().toISOString();
  if (outcome === "accepted") healthState.eventsAccepted++;
  else healthState.recordFailures++;
}

export function noteAnalyticsEventRejected(): void {
  healthState.eventsRejected++;
}

export function getAnalyticsHealth(available = dbAvailable()): AnalyticsHealth {
  return {
    available,
    eventsAccepted: healthState.eventsAccepted,
    eventsRejected: healthState.eventsRejected,
    recordFailures: healthState.recordFailures,
    latency: {
      count: healthState.latency.count,
      totalMs: healthState.latency.totalMs,
      maxMs: healthState.latency.maxMs,
      buckets: [...healthState.latency.buckets],
    },
    lastEventAt: healthState.lastEventAt,
  };
}

/** Runtime privacy boundary for every event writer, including internal callers. */
export function assertPrivacySafeEvent(e: TrackedEvent): void {
  if (!EVENT_KINDS.includes(e.kind)) throw new Error("UNSAFE_ANALYTICS_EVENT_KIND");
  if (!SAFE_VISIT_ID.test(e.visit)) throw new Error("UNSAFE_ANALYTICS_VISIT");
  if (e.profileId != null && !SAFE_PROFILE_ID.test(e.profileId)) {
    throw new Error("UNSAFE_ANALYTICS_PROFILE");
  }
  if (e.citySlug != null && !SAFE_CITY_SLUG.test(e.citySlug)) {
    throw new Error("UNSAFE_ANALYTICS_CITY");
  }
  if (e.source !== "web" && e.source !== "tg") throw new Error("UNSAFE_ANALYTICS_SOURCE");
}

export const EMPTY_FUNNEL: FunnelMetrics = {
  paywall_view: 0,
  access_request: 0,
  payment_started: 0,
  payment_approved: 0,
  catalogue_view: 0,
};

let _ready: Promise<void> | null = null;

export function ensureAnalyticsSchema(): Promise<void> {
  _ready ??= (async () => {
    await ensureSchema();
    const s = sql();
    await s`
      CREATE TABLE IF NOT EXISTS events (
        id BIGSERIAL PRIMARY KEY,
        kind TEXT NOT NULL,
        visit TEXT NOT NULL,
        profile_id TEXT,
        city_slug TEXT,
        source TEXT NOT NULL DEFAULT 'web',
        created_at TIMESTAMPTZ NOT NULL DEFAULT now()
      )
    `;
    await s`CREATE INDEX IF NOT EXISTS idx_events_created ON events(created_at DESC)`;
    await s`CREATE INDEX IF NOT EXISTS idx_events_kind ON events(kind, created_at DESC)`;
    // When each lead changed status: gives the managers' response time.
    await s`
      CREATE TABLE IF NOT EXISTS lead_status_log (
        id BIGSERIAL PRIMARY KEY,
        lead_id UUID NOT NULL,
        status TEXT NOT NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now()
      )
    `;
    await s`CREATE INDEX IF NOT EXISTS idx_lead_status_log_lead ON lead_status_log(lead_id)`;
    // Who changed the status (the manager's name): reply time per manager.
    await s`ALTER TABLE lead_status_log ADD COLUMN IF NOT EXISTS actor TEXT`;
  })().catch((e) => {
    _ready = null;
    throw e;
  });
  return _ready;
}

export async function recordEvent(e: TrackedEvent): Promise<void> {
  assertPrivacySafeEvent(e);
  if (!dbAvailable()) return;
  const started = Date.now();
  try {
    await ensureAnalyticsSchema();
    await sql()`
      INSERT INTO events (kind, visit, profile_id, city_slug, source)
      VALUES (${e.kind}, ${e.visit}, ${e.profileId ?? null}, ${e.citySlug ?? null}, ${e.source})
    `;
    observeEvent(Date.now() - started, "accepted");
  } catch (error) {
    observeEvent(Date.now() - started, "failure");
    throw error;
  }
}

export async function recordLeadStatus(
  leadId: string,
  status: string,
  actor?: string | null,
): Promise<void> {
  if (!dbAvailable()) return;
  try {
    await ensureAnalyticsSchema();
    await sql()`
      INSERT INTO lead_status_log (lead_id, status, actor)
      VALUES (${leadId}, ${status}, ${actor?.slice(0, 120) || null})`;
  } catch (e) {
    console.error("[analytics] status log failed:", e);
  }
}

/** Events older than this are deleted; aggregates for the dashboard need 90 days. */
export async function purgeOldEvents(days = 400): Promise<void> {
  if (!dbAvailable()) return;
  await ensureAnalyticsSchema();
  await sql()`DELETE FROM events WHERE created_at < now() - make_interval(days => ${days}::int)`;
}

export type DayRow = { day: string; views: number; priceClicks: number; leads: number };
export type ProfileRowStat = {
  profileId: string;
  name: string;
  views: number;
  priceClicks: number;
  leads: number;
};
export type CityRowStat = { city: string; leads: number };
export type CatalogueRevenue = {
  available: boolean;
  stars: number;
  payments: number;
  /** Payments in the selected cohort that are currently refunded. */
  refunds: number;
  /** Stars attached to refunded payments in the selected payment cohort. */
  refundedStars: number;
  activeAccess: number;
  pendingManualOrders: number;
};

export type CataloguePaymentRow = {
  status: string;
  stars: number | null;
};

/**
 * Aggregate only payment status and amount. The caller deliberately passes no
 * guest or charge identifiers, keeping refund reporting privacy-safe.
 *
 * The payments table has no refund timestamp, so refunds are measured against
 * the payment cohort (`created_at`) rather than pretending to be refund-date
 * events. The dashboard documentation calls out this limitation explicitly.
 */
export function summarizeCataloguePayments(rows: readonly CataloguePaymentRow[]): {
  stars: number;
  payments: number;
  refunds: number;
  refundedStars: number;
} {
  return rows.reduce(
    (out, row) => {
      const stars = Math.max(0, Number(row.stars ?? 0));
      if (row.status === "paid") {
        out.payments++;
        out.stars += stars;
      } else if (row.status === "refunded") {
        out.refunds++;
        out.refundedStars += stars;
      }
      return out;
    },
    { stars: 0, payments: 0, refunds: 0, refundedStars: 0 },
  );
}

/** Published profiles with and without a price guide: does showing a price bring requests? */
export type PriceSplitSide = { profiles: number; views: number; leads: number };
export type PriceSplit = { priced: PriceSplitSide; unpriced: PriceSplitSide };
const EMPTY_PRICE_SPLIT: PriceSplit = {
  priced: { profiles: 0, views: 0, leads: 0 },
  unpriced: { profiles: 0, views: 0, leads: 0 },
};

export type Analytics = {
  days: number;
  totals: {
    visits: number;
    profileVisits: number;
    priceVisits: number;
    leads: number;
    leadsFromTelegram: number;
  };
  daily: DayRow[];
  profiles: ProfileRowStat[];
  cities: CityRowStat[];
  response: { taken: number; medianMinutes: number | null; within1h: number };
  /** Closed requests of the period and how many of them fell through. */
  outcomes: { closed: number; lost: number };
  sources: { web: number; tg: number };
  /** Distinct anonymous visits reaching each paid-catalogue funnel stage. */
  funnel: FunnelMetrics;
  health: AnalyticsHealth;
  catalogue: CatalogueRevenue;
  priceSplit: PriceSplit;
  /** Requests by weekday (Mon…Sun) × hour, agency time (src/lib/demand-heatmap.ts). */
  demandHours: DemandGrid;
  /** Manager reply time by the hour a request was written (agency time). */
  responseByHour: HourResponse[];
};

export const EMPTY_ANALYTICS = (days: number): Analytics => ({
  days,
  totals: { visits: 0, profileVisits: 0, priceVisits: 0, leads: 0, leadsFromTelegram: 0 },
  daily: [],
  profiles: [],
  cities: [],
  response: { taken: 0, medianMinutes: null, within1h: 0 },
  outcomes: { closed: 0, lost: 0 },
  sources: { web: 0, tg: 0 },
  funnel: { ...EMPTY_FUNNEL },
  health: getAnalyticsHealth(false),
  catalogue: {
    available: false,
    stars: 0,
    payments: 0,
    refunds: 0,
    refundedStars: 0,
    activeAccess: 0,
    pendingManualOrders: 0,
  },
  priceSplit: EMPTY_PRICE_SPLIT,
  demandHours: emptyGrid(),
  responseByHour: [],
});

/** Everything the dashboard shows, for the last `days` days (Moscow calendar days). */
export async function getAnalytics(days: number): Promise<Analytics> {
  if (!dbAvailable()) return EMPTY_ANALYTICS(days);
  await ensureAnalyticsSchema();
  const s = sql();
  const tz = "Europe/Moscow";
  // The period is `days` whole calendar days ending today (Moscow), the same
  // days the daily chart shows. A rolling "now minus N×24h" window would cut
  // the first day short and make the totals disagree with the chart.
  const [{ since }] = await s<{ since: Date }[]>`
    SELECT (((now() AT TIME ZONE ${tz})::date - (${days}::int - 1))::timestamp
      AT TIME ZONE ${tz}) AS since`;

  const [totals] = await s<
    {
      visits: number;
      profile_visits: number;
      price_visits: number;
      web: number;
      tg: number;
      paywall_views: number;
      access_requests: number;
      payment_starts: number;
      payment_approvals: number;
      catalogue_views: number;
    }[]
  >`
    SELECT
      COUNT(DISTINCT visit)::int AS visits,
      COUNT(DISTINCT visit) FILTER (WHERE kind = 'profile_view')::int AS profile_visits,
      COUNT(DISTINCT visit) FILTER (WHERE kind IN ('price_click', 'book_open'))::int AS price_visits,
      COUNT(DISTINCT visit) FILTER (WHERE source = 'web')::int AS web,
      COUNT(DISTINCT visit) FILTER (WHERE source = 'tg')::int AS tg,
      COUNT(DISTINCT visit) FILTER (WHERE kind = 'paywall_view')::int AS paywall_views,
      COUNT(DISTINCT visit) FILTER (WHERE kind = 'access_request')::int AS access_requests,
      COUNT(DISTINCT visit) FILTER (WHERE kind = 'payment_started')::int AS payment_starts,
      COUNT(DISTINCT visit) FILTER (WHERE kind = 'payment_approved')::int AS payment_approvals,
      COUNT(DISTINCT visit) FILTER (WHERE kind = 'catalogue_view')::int AS catalogue_views
    FROM events WHERE created_at >= ${since}`;

  const [leadTotals] = await s<{ leads: number; tg: number; closed: number; lost: number }[]>`
    SELECT COUNT(*)::int AS leads, COUNT(*) FILTER (WHERE tg_user_id IS NOT NULL)::int AS tg,
      COUNT(*) FILTER (WHERE status = 'closed')::int AS closed,
      COUNT(*) FILTER (WHERE status = 'closed' AND outcome = 'lost')::int AS lost
    FROM leads WHERE created_at >= ${since}`;

  const daily = await s<{ day: string; views: number; price_clicks: number; leads: number }[]>`
    WITH d AS (
      SELECT generate_series(
        (now() AT TIME ZONE ${tz})::date - (${days}::int - 1),
        (now() AT TIME ZONE ${tz})::date,
        interval '1 day'
      )::date AS day
    ),
    e AS (
      SELECT (created_at AT TIME ZONE ${tz})::date AS day,
        COUNT(*) FILTER (WHERE kind = 'profile_view')::int AS views,
        COUNT(*) FILTER (WHERE kind = 'price_click')::int AS price_clicks
      FROM events WHERE created_at >= ${since} GROUP BY 1
    ),
    l AS (
      SELECT (created_at AT TIME ZONE ${tz})::date AS day, COUNT(*)::int AS leads
      FROM leads WHERE created_at >= ${since} GROUP BY 1
    )
    SELECT to_char(d.day, 'YYYY-MM-DD') AS day,
      COALESCE(e.views, 0) AS views,
      COALESCE(e.price_clicks, 0) AS price_clicks,
      COALESCE(l.leads, 0) AS leads
    FROM d LEFT JOIN e USING (day) LEFT JOIN l USING (day)
    ORDER BY d.day`;

  const profiles = await s<
    { profile_id: string; name: string; views: number; price_clicks: number; leads: number }[]
  >`
    WITH v AS (
      SELECT profile_id,
        COUNT(DISTINCT visit) FILTER (WHERE kind = 'profile_view')::int AS views,
        COUNT(DISTINCT visit) FILTER (WHERE kind = 'price_click')::int AS price_clicks
      FROM events WHERE created_at >= ${since} AND profile_id IS NOT NULL GROUP BY 1
    ),
    l AS (
      SELECT profile_id::text AS profile_id, MAX(profile_name) AS name, COUNT(*)::int AS leads
      FROM leads WHERE created_at >= ${since} AND profile_id IS NOT NULL GROUP BY 1
    )
    SELECT COALESCE(v.profile_id, l.profile_id) AS profile_id,
      COALESCE(p.name, l.name, '—') AS name,
      COALESCE(v.views, 0) AS views,
      COALESCE(v.price_clicks, 0) AS price_clicks,
      COALESCE(l.leads, 0) AS leads
    FROM v FULL OUTER JOIN l ON l.profile_id = v.profile_id
    LEFT JOIN profiles p ON p.id::text = COALESCE(v.profile_id, l.profile_id)
    ORDER BY leads DESC, price_clicks DESC, views DESC
    LIMIT 10`;

  // Split by the profile's current price guide (not the one at view time):
  // good enough to see whether priced profiles convert better.
  const split = await s<{ priced: boolean; profiles: number; views: number; leads: number }[]>`
    WITH v AS (
      SELECT profile_id, COUNT(DISTINCT visit)::int AS views
      FROM events WHERE created_at >= ${since} AND kind = 'profile_view'
        AND profile_id IS NOT NULL GROUP BY 1
    ),
    l AS (
      SELECT profile_id::text AS profile_id, COUNT(*)::int AS leads
      FROM leads WHERE created_at >= ${since} AND profile_id IS NOT NULL GROUP BY 1
    )
    SELECT COALESCE(p.price_from, 0) > 0 AS priced,
      COUNT(*)::int AS profiles,
      COALESCE(SUM(v.views), 0)::int AS views,
      COALESCE(SUM(l.leads), 0)::int AS leads
    FROM profiles p
    LEFT JOIN v ON v.profile_id = p.id::text
    LEFT JOIN l ON l.profile_id = p.id::text
    WHERE p.status = 'published' AND NOT p.private
    GROUP BY 1`;
  const sideOf = (priced: boolean): PriceSplitSide => {
    const r = split.find((x) => x.priced === priced);
    return r
      ? { profiles: r.profiles, views: r.views, leads: r.leads }
      : { profiles: 0, views: 0, leads: 0 };
  };

  const cities = await s<{ city: string; leads: number }[]>`
    SELECT city, COUNT(*)::int AS leads FROM leads
    WHERE created_at >= ${since} AND city <> ''
    GROUP BY city ORDER BY leads DESC LIMIT 8`;

  const [resp] = await s<{ taken: number; median: number | null; within1h: number }[]>`
    WITH t AS (
      SELECT l.id, EXTRACT(EPOCH FROM (MIN(g.created_at) - l.created_at)) / 60 AS minutes
      FROM leads l JOIN lead_status_log g ON g.lead_id = l.id AND g.status <> 'new'
      WHERE l.created_at >= ${since}
      GROUP BY l.id, l.created_at
    )
    SELECT COUNT(*)::int AS taken,
      percentile_cont(0.5) WITHIN GROUP (ORDER BY minutes)::float AS median,
      COUNT(*) FILTER (WHERE minutes <= 60)::int AS within1h
    FROM t`;

  const hours = await s<{ dow: number; hour: number; n: number }[]>`
    SELECT EXTRACT(ISODOW FROM created_at AT TIME ZONE ${tz})::int AS dow,
      EXTRACT(HOUR FROM created_at AT TIME ZONE ${tz})::int AS hour,
      COUNT(*)::int AS n
    FROM leads WHERE created_at >= ${since}
    GROUP BY 1, 2`;

  const byHour = await s<{ hour: number; taken: number; median: number }[]>`
    WITH t AS (
      SELECT EXTRACT(HOUR FROM l.created_at AT TIME ZONE ${tz})::int AS hour,
        EXTRACT(EPOCH FROM (MIN(g.created_at) - l.created_at)) / 60 AS minutes
      FROM leads l JOIN lead_status_log g ON g.lead_id = l.id AND g.status <> 'new'
      WHERE l.created_at >= ${since}
      GROUP BY l.id, l.created_at
    )
    SELECT hour, COUNT(*)::int AS taken,
      percentile_cont(0.5) WITHIN GROUP (ORDER BY minutes)::float AS median
    FROM t GROUP BY hour ORDER BY hour`;

  // Paid-catalogue tables are optional during first deploys and in local
  // previews. Detect each table before querying it so analytics never makes
  // the whole admin dashboard fail during a partial migration.
  const [catalogueTables] = await s<{ payments: boolean; access: boolean; manual: boolean }[]>`
    SELECT
      to_regclass('public.club_payments') IS NOT NULL AS payments,
      to_regclass('public.club_access') IS NOT NULL AS access,
      to_regclass('public.club_manual_orders') IS NOT NULL AS manual`;
  const catalogue: CatalogueRevenue = {
    available: false,
    stars: 0,
    payments: 0,
    refunds: 0,
    refundedStars: 0,
    activeAccess: 0,
    pendingManualOrders: 0,
  };
  if (catalogueTables?.payments) {
    const [paid] = await s<
      {
        stars: number;
        payments: number;
        refunds: number;
        refunded_stars: number;
      }[]
    >`
      SELECT COALESCE(SUM(stars) FILTER (WHERE status = 'paid'), 0)::float8 AS stars,
        COUNT(*) FILTER (WHERE status = 'paid')::int AS payments,
        COUNT(*) FILTER (WHERE status = 'refunded')::int AS refunds,
        COALESCE(SUM(stars) FILTER (WHERE status = 'refunded'), 0)::float8 AS refunded_stars
      FROM club_payments
      WHERE status IN ('paid', 'refunded') AND created_at >= ${since}`;
    catalogue.stars = paid?.stars ?? 0;
    catalogue.payments = paid?.payments ?? 0;
    catalogue.refunds = paid?.refunds ?? 0;
    catalogue.refundedStars = paid?.refunded_stars ?? 0;
    catalogue.available = true;
  }
  if (catalogueTables?.access) {
    const [active] = await s<{ active: number }[]>`
      SELECT COUNT(DISTINCT tg_user_id)::int AS active
      FROM club_access WHERE expires_at > now()`;
    catalogue.activeAccess = active?.active ?? 0;
    catalogue.available = true;
  }
  if (catalogueTables?.manual) {
    const [pendingOrders] = await s<{ pending: number }[]>`
      SELECT COUNT(*)::int AS pending
      FROM club_manual_orders WHERE status = 'pending' AND expires_at > now()`;
    catalogue.pendingManualOrders = pendingOrders?.pending ?? 0;
    catalogue.available = true;
  }

  return {
    days,
    totals: {
      visits: totals?.visits ?? 0,
      profileVisits: totals?.profile_visits ?? 0,
      priceVisits: totals?.price_visits ?? 0,
      leads: leadTotals?.leads ?? 0,
      leadsFromTelegram: leadTotals?.tg ?? 0,
    },
    daily: daily.map((d) => ({
      day: d.day,
      views: d.views,
      priceClicks: d.price_clicks,
      leads: d.leads,
    })),
    profiles: profiles.map((p) => ({
      profileId: p.profile_id,
      name: p.name,
      views: p.views,
      priceClicks: p.price_clicks,
      leads: p.leads,
    })),
    cities,
    response: {
      taken: resp?.taken ?? 0,
      medianMinutes: resp?.median == null ? null : Math.round(resp.median),
      within1h: resp?.within1h ?? 0,
    },
    outcomes: { closed: leadTotals?.closed ?? 0, lost: leadTotals?.lost ?? 0 },
    sources: { web: totals?.web ?? 0, tg: totals?.tg ?? 0 },
    funnel: {
      paywall_view: totals?.paywall_views ?? 0,
      access_request: totals?.access_requests ?? 0,
      payment_started: totals?.payment_starts ?? 0,
      payment_approved: totals?.payment_approvals ?? 0,
      catalogue_view: totals?.catalogue_views ?? 0,
    },
    health: getAnalyticsHealth(true),
    catalogue,
    priceSplit: { priced: sideOf(true), unpriced: sideOf(false) },
    demandHours: buildGrid(hours),
    responseByHour: byHour.map((r) => ({
      hour: r.hour,
      taken: r.taken,
      medianMinutes: Math.round(r.median),
    })),
  };
}

/**
 * Typical manager reply time for guests (last 30 days): the median minutes
 * from a request to its first status change. Null until there is enough data
 * to be honest about it.
 */
export async function getPublicResponseTime(minSample = 5): Promise<number | null> {
  if (!dbAvailable()) return null;
  await ensureAnalyticsSchema();
  const [r] = await sql()<{ n: number; median: number | null }[]>`
    WITH t AS (
      SELECT EXTRACT(EPOCH FROM (MIN(g.created_at) - l.created_at)) / 60 AS minutes
      FROM leads l JOIN lead_status_log g ON g.lead_id = l.id AND g.status <> 'new'
      WHERE l.created_at >= now() - interval '30 days'
      GROUP BY l.id, l.created_at
    )
    SELECT COUNT(*)::int AS n,
      percentile_cont(0.5) WITHIN GROUP (ORDER BY minutes)::float AS median
    FROM t`;
  if (!r || r.n < minSample || r.median == null) return null;
  return Math.max(1, Math.round(r.median));
}

export type ManagerScore = {
  /** The manager's name as it was logged (@username or first name). */
  name: string;
  /** Guest requests this manager took (first moved off "new"). */
  taken: number;
  /** Median minutes from a request to this manager's first move on it. */
  medianMinutes: number | null;
  /** Requests this manager closed as "состоялась". */
  won: number;
  /** Requests this manager closed as "не договорились". */
  lost: number;
  /** Replies this manager sent to clients in the window. */
  replies: number;
};

/**
 * Per-manager scoreboard for the owner, over the last `days` days. Response
 * time and won/lost come from the lead status log (who moved each request);
 * replies from the message archive. Managers with no activity are left out.
 */
export async function managerScoreboard(days = 30): Promise<ManagerScore[]> {
  if (!dbAvailable()) return [];
  await ensureAnalyticsSchema();
  const s = sql();
  const since = `${Math.max(1, Math.min(365, Math.round(days)))} days`;
  // First move off "new" per request: who took it and how fast.
  const taken = await s<{ name: string; taken: number; median: number | null }[]>`
    WITH first_change AS (
      SELECT DISTINCT ON (g.lead_id) g.lead_id, g.actor,
        EXTRACT(EPOCH FROM (g.created_at - l.created_at)) / 60 AS minutes
      FROM lead_status_log g JOIN leads l ON l.id = g.lead_id
      WHERE g.status <> 'new' AND g.actor IS NOT NULL
        AND l.created_at >= now() - ${since}::interval
      ORDER BY g.lead_id, g.created_at ASC
    )
    SELECT actor AS name, COUNT(*)::int AS taken,
      percentile_cont(0.5) WITHIN GROUP (ORDER BY minutes)::float AS median
    FROM first_change GROUP BY actor`;
  // Final close per request: who closed it and with which outcome.
  const closed = await s<{ name: string; outcome: string | null; n: number }[]>`
    WITH last_close AS (
      SELECT DISTINCT ON (g.lead_id) g.lead_id, g.actor, l.outcome
      FROM lead_status_log g JOIN leads l ON l.id = g.lead_id
      WHERE g.status = 'closed' AND g.actor IS NOT NULL
        AND l.created_at >= now() - ${since}::interval
      ORDER BY g.lead_id, g.created_at DESC
    )
    SELECT actor AS name, outcome, COUNT(*)::int AS n FROM last_close GROUP BY actor, outcome`;
  // Replies sent to clients in the window.
  const replies = await s<{ name: string; n: number }[]>`
    SELECT author AS name, COUNT(*)::int AS n FROM client_messages
    WHERE direction = 'out' AND delivered AND author IS NOT NULL
      AND author NOT IN ('бот', 'CRM', 'система')
      AND created_at >= now() - ${since}::interval
    GROUP BY author`;

  const by = new Map<string, ManagerScore>();
  const row = (name: string) => {
    let r = by.get(name);
    if (!r)
      by.set(name, (r = { name, taken: 0, medianMinutes: null, won: 0, lost: 0, replies: 0 }));
    return r;
  };
  for (const t of taken) {
    const r = row(t.name);
    r.taken = t.taken;
    r.medianMinutes = t.median == null ? null : Math.max(1, Math.round(t.median));
  }
  for (const c of closed) {
    const r = row(c.name);
    if (c.outcome === "lost") r.lost += c.n;
    else r.won += c.n;
  }
  for (const rep of replies) row(rep.name).replies = rep.n;
  return [...by.values()].sort((a, b) => b.won - a.won || b.taken - a.taken);
}
