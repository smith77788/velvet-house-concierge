import { dbAvailable, sql } from "./db";
import { ensureAnalyticsSchema } from "./analytics";
import { ensureComplianceSchema } from "./compliance";
import { ensureVideoCheckSchema, VIDEO_FRESH_DAYS } from "./video-check";
import { ensureStudioSchema } from "./studio";
import { findPhotoMatches } from "./photo-hash";

// What the owner needs to judge the business, beyond traffic: the whole road
// from a profile view to money, how fast each manager answers, whether guests
// come back, which profiles turn views into requests (and which only collect
// views), how guests pay, and how much of the catalogue is verified.

export type InsightsManager = { actor: string; taken: number; medianMinutes: number | null };
export type InsightsProfile = { profileId: string; name: string; views: number; leads: number };

export type Insights = {
  days: number;
  funnel: { visitors: number; leads: number; answered: number; done: number; paid: number };
  managers: InsightsManager[];
  guests: { withRequests: number; returning: number };
  /** Profiles turning views into requests best (at least 10 viewers). */
  converting: InsightsProfile[];
  /** Many viewers, no request: the card, photos or price need work. */
  stuck: InsightsProfile[];
  payments: { stars: number; crypto: number; manual: number; starsSum: number };
  trust: {
    published: number;
    ageChecked: number;
    consent: number;
    videoFresh: number;
    photoMatches: number;
    pendingVideo: number;
    pendingPhotos: number;
  };
};

export const EMPTY_INSIGHTS = (days: number): Insights => ({
  days,
  funnel: { visitors: 0, leads: 0, answered: 0, done: 0, paid: 0 },
  managers: [],
  guests: { withRequests: 0, returning: 0 },
  converting: [],
  stuck: [],
  payments: { stars: 0, crypto: 0, manual: 0, starsSum: 0 },
  trust: {
    published: 0,
    ageChecked: 0,
    consent: 0,
    videoFresh: 0,
    photoMatches: 0,
    pendingVideo: 0,
    pendingPhotos: 0,
  },
});

export async function getInsights(days: number): Promise<Insights> {
  if (!dbAvailable()) return EMPTY_INSIGHTS(days);
  await ensureAnalyticsSchema();
  const s = sql();
  const tz = "Europe/Moscow";
  const [{ since }] = await s<{ since: Date }[]>`
    SELECT (((now() AT TIME ZONE ${tz})::date - (${days}::int - 1))::timestamp
      AT TIME ZONE ${tz}) AS since`;
  const out = EMPTY_INSIGHTS(days);

  const [f] = await s<{ visitors: number; leads: number; answered: number; done: number }[]>`
    SELECT
      (SELECT COUNT(DISTINCT visit)::int FROM events
        WHERE kind = 'profile_view' AND created_at >= ${since}) AS visitors,
      COUNT(*)::int AS leads,
      COUNT(*) FILTER (WHERE status <> 'new' OR EXISTS (
        SELECT 1 FROM lead_status_log g WHERE g.lead_id = l.id AND g.status <> 'new'))::int AS answered,
      COUNT(*) FILTER (WHERE status = 'closed' AND COALESCE(outcome, 'done') = 'done')::int AS done
    FROM leads l WHERE created_at >= ${since}`;
  out.funnel = { ...out.funnel, ...f };

  const managers = await s<{ actor: string; taken: number; median: number | null }[]>`
    WITH first AS (
      SELECT DISTINCT ON (l.id) l.id, g.actor,
        EXTRACT(EPOCH FROM (g.created_at - l.created_at)) / 60 AS minutes
      FROM leads l JOIN lead_status_log g ON g.lead_id = l.id AND g.status <> 'new'
      WHERE l.created_at >= ${since}
      ORDER BY l.id, g.created_at
    )
    SELECT COALESCE(NULLIF(actor, ''), 'без имени') AS actor, COUNT(*)::int AS taken,
      percentile_cont(0.5) WITHIN GROUP (ORDER BY minutes)::float AS median
    FROM first GROUP BY 1 ORDER BY taken DESC LIMIT 10`;
  out.managers = managers.map((m) => ({
    actor: m.actor,
    taken: m.taken,
    medianMinutes: m.median == null ? null : Math.max(0, Math.round(m.median)),
  }));

  const [g] = await s<{ with_requests: number; returning: number }[]>`
    WITH p AS (
      SELECT tg_user_id, COUNT(*) AS n FROM leads
      WHERE created_at >= ${since} AND tg_user_id IS NOT NULL GROUP BY 1
    )
    SELECT COUNT(*)::int AS with_requests,
      COUNT(*) FILTER (WHERE n > 1 OR EXISTS (
        SELECT 1 FROM leads o WHERE o.tg_user_id = p.tg_user_id AND o.created_at < ${since}))::int AS returning
    FROM p`;
  out.guests = { withRequests: g?.with_requests ?? 0, returning: g?.returning ?? 0 };

  const conv = await s<{ profile_id: string; name: string; views: number; leads: number }[]>`
    WITH v AS (
      SELECT profile_id, COUNT(DISTINCT visit)::int AS views FROM events
      WHERE kind = 'profile_view' AND created_at >= ${since} AND profile_id IS NOT NULL
      GROUP BY 1
    ),
    l AS (
      SELECT profile_id::text AS profile_id, COUNT(*)::int AS leads FROM leads
      WHERE created_at >= ${since} AND profile_id IS NOT NULL GROUP BY 1
    )
    SELECT v.profile_id, p.name, v.views, COALESCE(l.leads, 0) AS leads
    FROM v JOIN profiles p ON p.id::text = v.profile_id
    LEFT JOIN l ON l.profile_id = v.profile_id
    WHERE p.status = 'published'`;
  const rows = conv.map((r) => ({
    profileId: r.profile_id,
    name: r.name,
    views: r.views,
    leads: r.leads,
  }));
  out.converting = rows
    .filter((r) => r.views >= 10 && r.leads > 0)
    .sort((a, b) => b.leads / b.views - a.leads / a.views)
    .slice(0, 5);
  out.stuck = rows
    .filter((r) => r.views >= 20 && r.leads === 0)
    .sort((a, b) => b.views - a.views)
    .slice(0, 5);

  const [t] = await s<{ payments: boolean; manual: boolean }[]>`
    SELECT to_regclass('public.club_payments') IS NOT NULL AS payments,
      to_regclass('public.club_manual_orders') IS NOT NULL AS manual`;
  if (t?.payments) {
    const [p] = await s<{ stars: number; crypto: number; stars_sum: number }[]>`
      SELECT COUNT(*) FILTER (WHERE provider = 'stars')::int AS stars,
        COUNT(*) FILTER (WHERE provider <> 'stars')::int AS crypto,
        COALESCE(SUM(stars) FILTER (WHERE provider = 'stars'), 0)::float8 AS stars_sum
      FROM club_payments WHERE status = 'paid' AND created_at >= ${since}`;
    out.payments.stars = p?.stars ?? 0;
    out.payments.crypto = p?.crypto ?? 0;
    out.payments.starsSum = p?.stars_sum ?? 0;
  }
  if (t?.manual) {
    const [m] = await s<{ n: number }[]>`
      SELECT COUNT(*)::int AS n FROM club_manual_orders
      WHERE status = 'paid' AND updated_at >= ${since}`;
    out.payments.manual = m?.n ?? 0;
  }
  out.funnel.paid = out.payments.stars + out.payments.crypto + out.payments.manual;

  await ensureComplianceSchema();
  await ensureVideoCheckSchema();
  await ensureStudioSchema();
  const [tr] = await s<
    {
      published: number;
      age: number;
      consent: number;
      video: number;
      pending_video: number;
      pending_photos: number;
    }[]
  >`
    SELECT
      COUNT(*)::int AS published,
      COUNT(*) FILTER (WHERE c.age_checked_at IS NOT NULL)::int AS age,
      COUNT(*) FILTER (WHERE c.consent_at IS NOT NULL)::int AS consent,
      COUNT(*) FILTER (WHERE EXISTS (
        SELECT 1 FROM profile_video_checks v WHERE v.profile_id = p.id AND v.status = 'approved'
          AND v.reviewed_at > now() - make_interval(days => ${VIDEO_FRESH_DAYS})))::int AS video,
      (SELECT COUNT(*)::int FROM profile_video_checks WHERE status = 'pending') AS pending_video,
      (SELECT COUNT(*)::int FROM photo_submissions WHERE status = 'pending') AS pending_photos
    FROM profiles p LEFT JOIN profile_compliance c ON c.profile_id = p.id
    WHERE p.status = 'published'`;
  out.trust = {
    published: tr?.published ?? 0,
    ageChecked: tr?.age ?? 0,
    consent: tr?.consent ?? 0,
    videoFresh: tr?.video ?? 0,
    photoMatches: (await findPhotoMatches(1000).catch(() => [])).length,
    pendingVideo: tr?.pending_video ?? 0,
    pendingPhotos: tr?.pending_photos ?? 0,
  };
  return out;
}
