import { dbAvailable, getSettings, setSettingWithAudit, sql } from "../db";
import { withDistributedJobLock } from "../distributed-job-lock";
import { noteJob } from "../job-health";
import { ensureMarketingSchema } from "./schema";
import { mktAudit, type MarketingActor } from "./audit";
import { identityHash, piiKeysReady, subjectHash } from "./pii";
import { CONSENT_TEXT_VERSION, suppressHashes } from "./consent";
import { findMergeCandidates, syncIdentities } from "./identity";
import { syncSources, syncTouches } from "./sources";
import { recomputeAttributions } from "./attribution";
import { expireImportBatches } from "./quarantine";
import { COUNTRY_RE, isMarketingChannel, type ChannelPolicy, type PolicyStatus } from "./policy";

// The module's switch, its hourly job and its retention rules.
// Off by default (setting marketing_module = "1" turns it on, owner only, and
// only once both encryption secrets are configured). While off, only the
// retention sweep runs, because deleting expired data is a duty either way.

export const MARKETING_SETTING = "marketing_module";
const TICK_MS = 60 * 60 * 1000;

export async function marketingEnabled(): Promise<boolean> {
  if (!dbAvailable()) return false;
  return (await getSettings())[MARKETING_SETTING] === "1";
}

export async function setMarketingEnabled(on: boolean, actor: MarketingActor): Promise<void> {
  if (on && !piiKeysReady()) throw new Error("MKT_PII_KEYS_MISSING");
  await ensureMarketingSchema();
  await setSettingWithAudit(
    MARKETING_SETTING,
    on ? "1" : "0",
    actor.name,
    on ? "marketing on" : "marketing off",
  );
  await mktAudit({ actor, action: on ? "module_on" : "module_off", entity: "module" });
}

/** Stop list from what the CRM already knows: blocked bot, "Не присылать", erased guests. */
export async function syncSuppression(): Promise<number> {
  await ensureMarketingSchema();
  const s = sql();
  const [t] = await s<{ welcome: string | null; erased: string | null }[]>`
    SELECT to_regclass('welcome_series')::text AS welcome, to_regclass('privacy_erase_receipts')::text AS erased`;
  const groups: [string, "bot_blocked" | "opt_out_button" | "erased", Date | undefined][] = [];
  const collect = async (
    rows: { id: string; at?: Date }[],
    reason: "bot_blocked" | "opt_out_button" | "erased",
  ) => {
    for (const r of rows) groups.push([r.id, reason, r.at ? new Date(r.at) : undefined]);
  };
  await collect(
    await s<{ id: string; at: Date }[]>`
      SELECT tg_user_id::text AS id, bot_blocked_at AS at FROM clients
      WHERE bot_blocked_at IS NOT NULL AND tg_user_id IS NOT NULL`,
    "bot_blocked",
  );
  if (t.welcome) {
    await collect(
      await s<
        { id: string }[]
      >`SELECT tg_user_id::text AS id FROM welcome_series WHERE stopped_at IS NOT NULL`,
      "opt_out_button",
    );
  }
  if (t.erased) {
    await collect(
      await s<
        { id: string }[]
      >`SELECT DISTINCT tg_user_id::text AS id FROM privacy_erase_receipts WHERE NOT no_op`,
      "erased",
    );
  }
  let n = 0;
  for (const [id, reason, at] of groups) {
    const hash = identityHash("tg_user_id", id);
    if (!hash) continue;
    const [known] = await s<{ created_at: Date }[]>`
      SELECT created_at FROM mkt_suppression WHERE kind = 'tg_user_id' AND value_hash = ${hash}`;
    // Known and nothing newer: skip. A bot block dated after the row (the
    // guest blocked again) goes through and moves the row's date forward.
    const newer = !!at && !!known && at > new Date(known.created_at);
    if (known && reason !== "erased" && !newer) continue;
    n += await suppressHashes([{ kind: "tg_user_id", hash }], reason, at);
  }
  return n;
}

/**
 * The old "news" toggle has no date, text or proof, so it is not marketing
 * consent. Those guests are marked as needing to confirm again.
 */
export async function markReconfirmNeeded(): Promise<number> {
  await ensureMarketingSchema();
  const s = sql();
  const rows = await s<{ id: string }[]>`
    SELECT id FROM clients WHERE notify_news LIMIT 5000`;
  let n = 0;
  for (const r of rows) {
    const subject = subjectHash(r.id);
    const [has] = await s`
      SELECT 1 FROM mkt_consent_events WHERE subject_hash = ${subject} AND channel = 'tg_bot' LIMIT 1`;
    if (has) continue;
    await s`
      INSERT INTO mkt_consent_events (client_id, subject_hash, channel, action, text_version, evidence, actor)
      VALUES (${r.id}, ${subject}, 'tg_bot', 'reconfirm_needed', ${CONSENT_TEXT_VERSION},
        'legacy notify_news toggle', 'system')`;
    n++;
  }
  return n;
}

export const RETENTION = {
  touchesMonths: 13,
  attributionsMonths: 24,
  decidedCandidatesDays: 90,
  auditYears: 3,
  orphanConsentYears: 3,
} as const;

/** Delete what has outlived its purpose. Runs whether or not the module is on. */
export async function purgeMarketing(): Promise<Record<string, number>> {
  await ensureMarketingSchema();
  const s = sql();
  const out: Record<string, number> = { batches: await expireImportBatches() };
  out.touches = (
    await s`DELETE FROM mkt_source_touches
      WHERE touched_at < now() - make_interval(months => ${RETENTION.touchesMonths}) RETURNING id`
  ).length;
  out.attributions = (
    await s`DELETE FROM mkt_booking_attributions
      WHERE completed_at < now() - make_interval(months => ${RETENTION.attributionsMonths}) RETURNING id`
  ).length;
  out.candidates = (
    await s`DELETE FROM mkt_merge_candidates WHERE status <> 'open'
      AND decided_at < now() - make_interval(days => ${RETENTION.decidedCandidatesDays}) RETURNING id`
  ).length;
  out.consent = (
    await s`DELETE FROM mkt_consent_events WHERE client_id IS NULL
      AND created_at < now() - make_interval(years => ${RETENTION.orphanConsentYears}) RETURNING id`
  ).length;
  out.audit = await s.begin(async (tx) => {
    await tx`SELECT set_config('mkt.retention', 'on', true)`;
    return (
      await tx`DELETE FROM mkt_audit
        WHERE created_at < now() - make_interval(years => ${RETENTION.auditYears}) RETURNING id`
    ).length;
  });
  return out;
}

/** One pass of the hourly job. */
export async function runMarketingPass(): Promise<void> {
  if (await marketingEnabled()) {
    await syncSources();
    await syncTouches();
    if (piiKeysReady()) {
      await syncIdentities();
      await findMergeCandidates();
      await syncSuppression();
      await markReconfirmNeeded();
    }
    await recomputeAttributions();
  }
  await purgeMarketing();
}

let timer: ReturnType<typeof setInterval> | undefined;

export function startMarketingJobs(): void {
  if (timer || !dbAvailable()) return;
  const tick = async () => {
    try {
      const result = await withDistributedJobLock("job:marketing", runMarketingPass);
      if (result.acquired) noteJob("marketing");
    } catch (e) {
      noteJob("marketing", e);
      console.error("[marketing] pass failed:", e);
    }
  };
  setTimeout(() => void tick(), 5 * 60_000).unref?.();
  timer = setInterval(() => void tick(), TICK_MS);
  timer.unref?.();
}

export async function listChannelPolicies(): Promise<ChannelPolicy[]> {
  await ensureMarketingSchema();
  return await sql()<ChannelPolicy[]>`SELECT * FROM mkt_channel_policies ORDER BY country, channel`;
}

/** Owner switches a channel off (or back on) for one country. */
export async function setChannelPolicy(
  input: { channel: string; country: string; status: PolicyStatus; note?: string },
  actor: MarketingActor,
): Promise<void> {
  await ensureMarketingSchema();
  if (!isMarketingChannel(input.channel)) throw new Error("UNKNOWN_CHANNEL");
  const country = input.country.trim().toUpperCase();
  if (!COUNTRY_RE.test(country)) throw new Error("UNKNOWN_COUNTRY");
  await sql()`
    INSERT INTO mkt_channel_policies (channel, country, status, rule_ref, reviewed_by, reviewed_at)
    VALUES (${input.channel}, ${country}, ${input.status}, ${(input.note ?? "").slice(0, 300)}, ${actor.name}, now())
    ON CONFLICT (channel, country) DO UPDATE SET status = EXCLUDED.status, rule_ref = EXCLUDED.rule_ref,
      reviewed_by = EXCLUDED.reviewed_by, reviewed_at = now()`;
  await mktAudit({
    actor,
    action: "channel_policy",
    entity: "channel_policy",
    entityId: `${input.channel}:${country}`,
    after: { status: input.status },
  });
}

export type MarketingCounts = {
  sources: Record<string, number>;
  openCandidates: number;
  quarantinedBatches: number;
  suppressed: number;
  consentGranted: number;
  reconfirmNeeded: number;
};

export async function marketingCounts(): Promise<MarketingCounts> {
  await ensureMarketingSchema();
  const s = sql();
  const [src, [c]] = await Promise.all([
    s<
      { status: string; n: number }[]
    >`SELECT status, COUNT(*)::int AS n FROM mkt_sources GROUP BY status`,
    s<{ cand: number; batches: number; supp: number; granted: number; reconfirm: number }[]>`
      SELECT
        (SELECT COUNT(*)::int FROM mkt_merge_candidates WHERE status = 'open') AS cand,
        (SELECT COUNT(*)::int FROM mkt_import_batches WHERE status = 'quarantined') AS batches,
        (SELECT COUNT(*)::int FROM mkt_suppression) AS supp,
        (SELECT COUNT(*)::int FROM (
          SELECT DISTINCT ON (subject_hash, channel) action FROM mkt_consent_events
          ORDER BY subject_hash, channel, created_at DESC, id DESC) x WHERE action = 'granted') AS granted,
        (SELECT COUNT(*)::int FROM (
          SELECT DISTINCT ON (subject_hash, channel) action FROM mkt_consent_events
          ORDER BY subject_hash, channel, created_at DESC, id DESC) x WHERE action = 'reconfirm_needed') AS reconfirm`,
  ]);
  return {
    sources: Object.fromEntries(src.map((r) => [r.status, r.n])),
    openCandidates: c.cand,
    quarantinedBatches: c.batches,
    suppressed: c.supp,
    consentGranted: c.granted,
    reconfirmNeeded: c.reconfirm,
  };
}
