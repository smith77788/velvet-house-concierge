import crypto from "node:crypto";
import postgres from "postgres";
import { broadcast, onBroadcast } from "./cluster-ipc";
import { normalizeProfileLocations, type ProfileLocationInput } from "@/lib/profile-locations";
import type { Availability } from "@/lib/cities";
import type { ConciergeBrief } from "@/lib/concierge-brief";
import { normalizeConciergeBrief } from "@/lib/concierge-brief";
import { FRESH_DAYS } from "@/lib/freshness";
import { dataKeyReady, openRow } from "./data-crypto";
import { sealedContact } from "./lead-contact-seal";

// Postgres data layer (Railway Postgres). Lazy singleton connection.
// When DATABASE_URL is unset (e.g. local dev without a DB) the app falls back
// to placeholder profiles — see src/lib/profiles.data.ts consumers.

export type { Availability } from "@/lib/cities";
export type ProfileStatus = "draft" | "published";
/** Who placed the profile: the model herself or an agency. */
/** Who the model works with: alone, a third-party agency, a manager, or with us. */
export type OwnerKind = "model" | "agency" | "manager" | "house";

export type DBProfile = {
  id: string;
  name: string;
  age: number;
  city_slug: string;
  languages: string[];
  interests: string[];
  short_intro: string;
  bio: string;
  height_cm: number | null;
  weight_kg: number | null;
  bust: string;
  measurements: string;
  details: Array<{ label: string; value: string }>;
  /** Agency price guide for the companion's time ("from …"); null = on request. */
  price_from?: number | null;
  price_currency?: string | null;
  price_unit?: string | null;
  availability: Availability;
  travel_available: boolean;
  featured: boolean;
  /** Closed catalogue: visible only to club members, never on the public site. */
  private: boolean;
  /** Who placed the profile (model / agency); null = not set. */
  owner_kind?: OwnerKind | null;
  status: ProfileStatus;
  source_message_id: number | null;
  /** Telegram channel the profile was forwarded from (re-forward = update). */
  source_chat_id: number | null;
  /** When the profile was last raised to the top (newest raise is listed first). */
  top_at: string | null;
  /** The profile stays in the top until this moment. */
  top_until: string | null;
  /** Post in the info channel announcing this profile (posted once). */
  channel_message_id: number | null;
  canonical_fingerprint: string | null;
  source_kind: ProfileSourceKind | null;
  source_payload: ProfileSourcePayload | null;
  source_received_at: string | null;
  import_idempotency_key: string | null;
  created_at: string;
  updated_at: string;
  /** Normalised cities; city_slug remains the backwards-compatible primary. */
  locations?: DBProfileLocation[];
};

export type DBProfileLocation = {
  profile_id: string;
  city_slug: string;
  is_primary: boolean;
  sort_order: number;
};

export type DBPhoto = {
  id: string;
  profile_id: string;
  file_name: string;
  sort_order: number;
};

export type LeadStatus = "new" | "in_progress" | "closed";

export type DBLead = {
  id: string;
  profile_id: string | null;
  profile_name: string | null;
  name: string;
  city: string;
  date: string | null;
  duration: string | null;
  language: string | null;
  method: string;
  contact: string;
  notes: string | null;
  intent_brief: ConciergeBrief | null;
  locale: string;
  tg_user_id: number | null;
  tg_username: string | null;
  /** The client card the request belongs to (set by the CRM on arrival). */
  client_id?: string | null;
  status: LeadStatus;
  /** How a closed request ended: "done" (or null, older rows) or "lost". */
  outcome?: LeadOutcome | null;
  /** Why a "lost" request fell through (LOSS_REASONS), set by a manager. */
  loss_reason?: string | null;
  created_at: string;
};

/** A closed request either took place or fell through ("не договорились"). */
export type LeadOutcome = "done" | "lost";

const DATABASE_URL = process.env.DATABASE_URL;

// One pool per process, kept on globalThis: the bot and the pages load
// separate copies of this module, and two pools would double the connections
// and leave one open on shutdown.
const pool = globalThis as typeof globalThis & {
  __trumpCurvesSql?: ReturnType<typeof postgres> | null;
  __trumpCurvesLockSql?: ReturnType<typeof postgres> | null;
};
let _schemaReady: Promise<void> | null = null;

export function dbAvailable(): boolean {
  return !!DATABASE_URL;
}

/** Lightweight readiness probe. Error details stay in server logs, never in the response. */
export async function probeDatabase(
  timeoutMs = 2_000,
): Promise<{ ok: boolean; latencyMs: number }> {
  const started = Date.now();
  if (!DATABASE_URL) return { ok: false, latencyMs: 0 };
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    await Promise.race([
      sql()`SELECT 1`,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error("database readiness timeout")), timeoutMs);
      }),
    ]);
    return { ok: true, latencyMs: Date.now() - started };
  } catch (error) {
    console.error(
      "[readyz] database probe failed:",
      error instanceof Error ? error.message : error,
    );
    return { ok: false, latencyMs: Date.now() - started };
  } finally {
    if (timer) clearTimeout(timer);
  }
}

function poolOptions(
  max: number,
  idleInTransactionMs = 0,
): postgres.Options<Record<string, never>> {
  return {
    max,
    idle_timeout: 20,
    // With only 5 connections, one query stuck on a lock or a Postgres
    // restart would leave every page and request spinning. Fail fast
    // instead, so callers fall back and the next request gets a connection.
    connect_timeout: 10,
    // idle_in_transaction_session_timeout: a transaction left open by a crashed
    // await (or a hung Telegram call inside one) keeps its row locks until the
    // connection dies; Postgres ends it instead. Not for the job-lock pool:
    // its transactions sit idle on purpose while the job works elsewhere.
    connection: {
      statement_timeout: 30_000,
      ...(idleInTransactionMs ? { idle_in_transaction_session_timeout: idleInTransactionMs } : {}),
    },
    // Railway internal Postgres requires no SSL; external needs it. Auto: on
    // when the host looks external.
    ssl: /proxy\.rlwy\.net|\.railway\.app|sslmode=require/.test(DATABASE_URL ?? "")
      ? "require"
      : undefined,
    // Every boot re-runs the idempotent DDL, and each `IF NOT EXISTS` that
    // finds its table/column/index makes Postgres send a NOTICE ("… already
    // exists, skipping"); the driver prints each one as a multi-line object,
    // burying real boot errors under hundreds of log lines. Keep others.
    onnotice: (n) => {
      if (!/skipping$/.test(String(n.message ?? ""))) console.log("[db] notice:", n.message);
    },
    // Personal data sealed with DATA_KEY (a lead's contact) is opened here, on
    // the way out of the driver, so every reader sees the plain value.
    transform: { row: { from: openRow } },
  };
}

export function sql() {
  if (!DATABASE_URL) throw new Error("DATABASE_URL is not set");
  if (!pool.__trumpCurvesSql)
    pool.__trumpCurvesSql = postgres(DATABASE_URL, poolOptions(5, 60_000));
  return pool.__trumpCurvesSql;
}

/**
 * A separate small pool only for the advisory-lock transactions of scheduled
 * jobs. A job holds its lock connection for its whole run and does its work
 * through `sql()`; sharing one pool of 5 meant five concurrent jobs could take
 * every connection and then wait forever for a sixth, freezing pages and bot.
 */
export function lockSql() {
  if (!DATABASE_URL) throw new Error("DATABASE_URL is not set");
  if (!pool.__trumpCurvesLockSql) {
    pool.__trumpCurvesLockSql = postgres(DATABASE_URL, poolOptions(12));
  }
  return pool.__trumpCurvesLockSql;
}

/** Close the connection pool (on shutdown), letting running queries finish. */
export async function closeDb(): Promise<void> {
  const s = pool.__trumpCurvesSql;
  const locks = pool.__trumpCurvesLockSql;
  pool.__trumpCurvesSql = null;
  pool.__trumpCurvesLockSql = null;
  _schemaReady = null;
  await Promise.all([s?.end({ timeout: 5 }), locks?.end({ timeout: 5 })]);
}

/**
 * The 18+ and consent gate, enforced by the database itself.
 *
 * A profile may be in status 'published' only while a manager's record says
 * the person's age was checked by a document AND the person consented to be
 * published, neither revoked nor expired (src/server/compliance.ts). Every
 * public surface (website, bot, channel, sitemap, collections) reads only
 * 'published' rows, so holding the status here hides the profile everywhere
 * at once without each query having to repeat the rule.
 *
 * - Publishing (insert or status change) without valid records stores the
 *   profile as a draft with compliance_hold_at set: «waiting for 18+/consent».
 * - Clearing or revoking a record moves a published profile to that hold at
 *   once (trigger on profile_compliance).
 * - When both records become valid, a held profile returns to the catalogue by
 *   itself. A manager who explicitly sets a held profile to draft releases the
 *   hold, so it then stays a draft.
 * - Records also expire with time; sweepComplianceHolds() (run on boot and by
 *   the leader on a timer) catches those, and the main catalogue queries also
 *   check vhc_profile_compliant() directly so an expiry hides a profile even
 *   between sweeps.
 */
async function ensurePublicationGate(s: ReturnType<typeof sql>): Promise<void> {
  await s`ALTER TABLE profiles ADD COLUMN IF NOT EXISTS compliance_hold_at TIMESTAMPTZ`;
  // Same definition as src/server/compliance.ts (which adds the same columns
  // idempotently): the gate needs the table before any catalogue query runs.
  await s`
    CREATE TABLE IF NOT EXISTS profile_compliance (
      profile_id UUID PRIMARY KEY REFERENCES profiles(id) ON DELETE CASCADE,
      age_checked_at TIMESTAMPTZ,
      age_checked_by TEXT,
      age_doc TEXT,
      age_expires_at TIMESTAMPTZ,
      age_revoked_at TIMESTAMPTZ,
      consent_at TIMESTAMPTZ,
      consent_by TEXT,
      consent_expires_at TIMESTAMPTZ,
      consent_revoked_at TIMESTAMPTZ,
      updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
    )
  `;
  await s`ALTER TABLE profile_compliance ADD COLUMN IF NOT EXISTS age_expires_at TIMESTAMPTZ`;
  await s`ALTER TABLE profile_compliance ADD COLUMN IF NOT EXISTS age_revoked_at TIMESTAMPTZ`;
  await s`ALTER TABLE profile_compliance ADD COLUMN IF NOT EXISTS consent_expires_at TIMESTAMPTZ`;
  await s`ALTER TABLE profile_compliance ADD COLUMN IF NOT EXISTS consent_revoked_at TIMESTAMPTZ`;
  // Function and trigger DDL from several processes booting at once can clash
  // ("tuple concurrently updated"): one at a time under a transaction lock.
  await s.begin(async (tx) => {
    await tx`SELECT pg_advisory_xact_lock(hashtextextended('vhc_publication_gate', 0))`;
    await tx.unsafe(`
      CREATE OR REPLACE FUNCTION vhc_profile_compliant(pid UUID) RETURNS BOOLEAN
      LANGUAGE sql STABLE AS $fn$
        SELECT EXISTS (
          SELECT 1 FROM profile_compliance c
          WHERE c.profile_id = pid
            AND c.age_checked_at IS NOT NULL AND c.age_revoked_at IS NULL
            AND (c.age_expires_at IS NULL OR c.age_expires_at > now())
            AND c.consent_at IS NOT NULL AND c.consent_revoked_at IS NULL
            AND (c.consent_expires_at IS NULL OR c.consent_expires_at > now())
        )
      $fn$`);
    await tx.unsafe(`
      CREATE OR REPLACE FUNCTION vhc_profiles_publication_gate() RETURNS trigger
      LANGUAGE plpgsql AS $fn$
      BEGIN
        IF NEW.status = 'published' THEN
          IF vhc_profile_compliant(NEW.id) THEN
            NEW.compliance_hold_at := NULL;
          ELSE
            NEW.status := 'draft';
            NEW.compliance_hold_at := COALESCE(NEW.compliance_hold_at, now());
          END IF;
        ELSIF TG_OP = 'UPDATE' AND OLD.compliance_hold_at IS NOT NULL
          AND NEW.compliance_hold_at IS NOT DISTINCT FROM OLD.compliance_hold_at THEN
          -- An explicit status write on a held profile (a manager keeps it as
          -- a draft): release the hold so it does not return by itself.
          NEW.compliance_hold_at := NULL;
        END IF;
        RETURN NEW;
      END
      $fn$`);
    await tx.unsafe(`DROP TRIGGER IF EXISTS vhc_profiles_publication_gate ON profiles`);
    await tx.unsafe(`
      CREATE TRIGGER vhc_profiles_publication_gate
      BEFORE INSERT OR UPDATE OF status ON profiles
      FOR EACH ROW EXECUTE FUNCTION vhc_profiles_publication_gate()`);
    await tx.unsafe(`
      CREATE OR REPLACE FUNCTION vhc_compliance_changed() RETURNS trigger
      LANGUAGE plpgsql AS $fn$
      DECLARE pid UUID;
      BEGIN
        IF TG_OP = 'DELETE' THEN pid := OLD.profile_id; ELSE pid := NEW.profile_id; END IF;
        IF vhc_profile_compliant(pid) THEN
          UPDATE profiles SET status = 'published'
           WHERE id = pid AND status = 'draft' AND compliance_hold_at IS NOT NULL;
        ELSE
          UPDATE profiles SET status = 'draft', compliance_hold_at = now()
           WHERE id = pid AND status = 'published';
        END IF;
        RETURN NULL;
      END
      $fn$`);
    await tx.unsafe(`DROP TRIGGER IF EXISTS vhc_compliance_changed ON profile_compliance`);
    await tx.unsafe(`
      CREATE TRIGGER vhc_compliance_changed
      AFTER INSERT OR UPDATE OR DELETE ON profile_compliance
      FOR EACH ROW EXECUTE FUNCTION vhc_compliance_changed()`);
  });
  await sweepComplianceHoldsWith(s);
}

async function sweepComplianceHoldsWith(
  s: ReturnType<typeof sql>,
): Promise<{ held: number; restored: number }> {
  const held = await s<{ id: string }[]>`
    UPDATE profiles SET status = 'draft', compliance_hold_at = now()
     WHERE status = 'published' AND NOT vhc_profile_compliant(id)
    RETURNING id`;
  const restored = await s<{ id: string }[]>`
    UPDATE profiles SET status = 'published'
     WHERE status = 'draft' AND compliance_hold_at IS NOT NULL AND vhc_profile_compliant(id)
    RETURNING id`;
  if (held.length || restored.length) {
    console.log(
      `[compliance] gate: ${held.length} profile(s) hidden (no valid 18+/consent), ` +
        `${restored.length} returned`,
    );
  }
  return { held: held.length, restored: restored.length };
}

/** Re-apply the 18+/consent gate (expired records). Leader timer and boot. */
export async function sweepComplianceHolds(): Promise<{ held: number; restored: number }> {
  if (!DATABASE_URL) return { held: 0, restored: 0 };
  await ensureSchema();
  return sweepComplianceHoldsWith(sql());
}

/** Held profiles (hidden for missing 18+/consent) that still have a channel post. */
export async function heldProfilesWithChannelPost(): Promise<string[]> {
  await ensureSchema();
  const rows = await sql()<{ id: string }[]>`
    SELECT id FROM profiles
     WHERE status <> 'published' AND compliance_hold_at IS NOT NULL
       AND channel_message_id IS NOT NULL`;
  return rows.map((r) => r.id);
}

/** Create tables if missing. Safe to call repeatedly; runs once per process. */
export function ensureSchema(): Promise<void> {
  if (!DATABASE_URL) return Promise.resolve();
  if (!_schemaReady) {
    const s = sql();
    _schemaReady = (async () => {
      await s`
        CREATE TABLE IF NOT EXISTS profiles (
          id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
          name TEXT NOT NULL,
          age INT NOT NULL DEFAULT 18,
          city_slug TEXT NOT NULL DEFAULT '',
          languages TEXT[] NOT NULL DEFAULT '{}',
          interests TEXT[] NOT NULL DEFAULT '{}',
          short_intro TEXT NOT NULL DEFAULT '',
          bio TEXT NOT NULL DEFAULT '',
          height_cm INT,
          availability TEXT NOT NULL DEFAULT 'available',
          travel_available BOOLEAN NOT NULL DEFAULT true,
          featured BOOLEAN NOT NULL DEFAULT false,
          status TEXT NOT NULL DEFAULT 'published',
          source_message_id BIGINT,
          created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
          updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
        )
      `;
      await s`
        CREATE TABLE IF NOT EXISTS photos (
          id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
          profile_id UUID NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
          file_name TEXT NOT NULL,
          sort_order INT NOT NULL DEFAULT 0,
          created_at TIMESTAMPTZ NOT NULL DEFAULT now()
        )
      `;
      await s`
        CREATE TABLE IF NOT EXISTS settings (
          key TEXT PRIMARY KEY,
          value TEXT NOT NULL DEFAULT '',
          updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
        )
      `;
      await s`
        CREATE TABLE IF NOT EXISTS settings_audit (
          id BIGSERIAL PRIMARY KEY,
          setting_key TEXT NOT NULL,
          before_value TEXT,
          after_value TEXT NOT NULL,
          actor TEXT NOT NULL DEFAULT 'system',
          reason TEXT NOT NULL DEFAULT '',
          created_at TIMESTAMPTZ NOT NULL DEFAULT now()
        )
      `;
      await s`CREATE INDEX IF NOT EXISTS idx_settings_audit_created ON settings_audit(created_at DESC)`;
      await s`CREATE INDEX IF NOT EXISTS idx_settings_audit_key ON settings_audit(setting_key, created_at DESC)`;
      await s`
        CREATE TABLE IF NOT EXISTS leads (
          id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
          profile_id UUID REFERENCES profiles(id) ON DELETE SET NULL,
          profile_name TEXT,
          name TEXT NOT NULL DEFAULT '',
          city TEXT NOT NULL DEFAULT '',
          date TEXT,
          duration TEXT,
          language TEXT,
          method TEXT NOT NULL DEFAULT '',
          contact TEXT NOT NULL DEFAULT '',
          notes TEXT,
          intent_brief JSONB,
          idempotency_key TEXT,
          locale TEXT NOT NULL DEFAULT 'ru',
          tg_user_id BIGINT,
          tg_username TEXT,
          status TEXT NOT NULL DEFAULT 'new',
          created_at TIMESTAMPTZ NOT NULL DEFAULT now()
        )
      `;
      await s`ALTER TABLE profiles ADD COLUMN IF NOT EXISTS source_chat_id BIGINT`;
      await s`ALTER TABLE profiles ADD COLUMN IF NOT EXISTS private BOOLEAN NOT NULL DEFAULT false`;
      // Placement type (model / agency). Also created by the listings module; the
      // idempotent add here keeps manual admin create/edit working on its own.
      await s`ALTER TABLE profiles ADD COLUMN IF NOT EXISTS owner_kind TEXT`;
      await s`ALTER TABLE profiles ADD COLUMN IF NOT EXISTS top_at TIMESTAMPTZ`;
      await s`ALTER TABLE profiles ADD COLUMN IF NOT EXISTS top_until TIMESTAMPTZ`;
      await s`ALTER TABLE profiles ADD COLUMN IF NOT EXISTS channel_message_id BIGINT`;
      await s`ALTER TABLE profiles ADD COLUMN IF NOT EXISTS canonical_fingerprint TEXT`;
      await s`ALTER TABLE profiles ADD COLUMN IF NOT EXISTS source_kind TEXT`;
      await s`ALTER TABLE profiles ADD COLUMN IF NOT EXISTS source_payload JSONB`;
      await s`ALTER TABLE profiles ADD COLUMN IF NOT EXISTS source_received_at TIMESTAMPTZ`;
      await s`ALTER TABLE profiles ADD COLUMN IF NOT EXISTS import_idempotency_key TEXT`;
      await s`ALTER TABLE profiles ADD COLUMN IF NOT EXISTS weight_kg INT`;
      await s`ALTER TABLE profiles ADD COLUMN IF NOT EXISTS bust TEXT NOT NULL DEFAULT ''`;
      await s`ALTER TABLE profiles ADD COLUMN IF NOT EXISTS measurements TEXT NOT NULL DEFAULT ''`;
      await s`ALTER TABLE profiles ADD COLUMN IF NOT EXISTS details JSONB NOT NULL DEFAULT '[]'::jsonb`;
      // Rows written with JSON.stringify hold a JSON string, which the site
      // read as "no details". Unwrap them once; later writes use s.json().
      await s`UPDATE profiles SET details = (details #>> '{}')::jsonb WHERE jsonb_typeof(details) = 'string'`;
      await s`ALTER TABLE profiles ADD COLUMN IF NOT EXISTS price_from INT`;
      await s`ALTER TABLE leads ADD COLUMN IF NOT EXISTS outcome TEXT`;
      await s`ALTER TABLE leads ADD COLUMN IF NOT EXISTS loss_reason TEXT`;
      // When the request was closed: retention counts from here, not from
      // when it was sent (a long request closed today is not "old").
      await s`ALTER TABLE leads ADD COLUMN IF NOT EXISTS closed_at TIMESTAMPTZ`;
      // Last failed attempt to copy a linked photo locally: dead links go to
      // the back of the queue instead of blocking the ones behind them.
      await s`ALTER TABLE photos ADD COLUMN IF NOT EXISTS link_copy_failed_at TIMESTAMPTZ`;
      await s`ALTER TABLE leads ADD COLUMN IF NOT EXISTS intent_brief JSONB`;
      await s`ALTER TABLE leads ADD COLUMN IF NOT EXISTS idempotency_key TEXT`;
      // Keyed hash of the normalised contact (lead-contact-seal.ts): lookups by
      // phone/@username/e-mail once the contact itself is sealed.
      await s`ALTER TABLE leads ADD COLUMN IF NOT EXISTS contact_key TEXT`;
      await s`CREATE INDEX IF NOT EXISTS idx_leads_contact_key ON leads(contact_key) WHERE contact_key IS NOT NULL`;
      await s`
        CREATE UNIQUE INDEX IF NOT EXISTS idx_leads_idempotency_key
        ON leads(idempotency_key) WHERE idempotency_key IS NOT NULL
      `;
      await s`ALTER TABLE profiles ADD COLUMN IF NOT EXISTS price_currency TEXT`;
      await s`ALTER TABLE profiles ADD COLUMN IF NOT EXISTS price_unit TEXT`;
      await s`CREATE INDEX IF NOT EXISTS idx_profiles_fingerprint ON profiles(canonical_fingerprint)`;
      await s`CREATE INDEX IF NOT EXISTS idx_profiles_import_key ON profiles(import_idempotency_key)`;
      await s`
        CREATE TABLE IF NOT EXISTS profile_audit_events (
          id BIGSERIAL PRIMARY KEY,
          profile_id UUID REFERENCES profiles(id) ON DELETE SET NULL,
          event TEXT NOT NULL,
          actor TEXT NOT NULL DEFAULT 'system',
          idempotency_key TEXT,
          payload JSONB NOT NULL DEFAULT '{}'::jsonb,
          created_at TIMESTAMPTZ NOT NULL DEFAULT now()
        )
      `;
      await s`CREATE INDEX IF NOT EXISTS idx_profile_audit_profile ON profile_audit_events(profile_id, created_at DESC)`;
      await s`CREATE INDEX IF NOT EXISTS idx_profile_audit_key ON profile_audit_events(idempotency_key)`;
      await s`
        CREATE TABLE IF NOT EXISTS profile_locations (
          profile_id UUID NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
          city_slug TEXT NOT NULL,
          is_primary BOOLEAN NOT NULL DEFAULT false,
          sort_order INT NOT NULL DEFAULT 0,
          PRIMARY KEY (profile_id, city_slug)
        )
      `;
      await s`CREATE INDEX IF NOT EXISTS idx_profile_locations_city ON profile_locations(city_slug)`;
      await s`
        CREATE UNIQUE INDEX IF NOT EXISTS idx_profile_locations_primary
        ON profile_locations(profile_id) WHERE is_primary
      `;
      // Existing profiles keep their old city as the single primary location.
      await s`
        INSERT INTO profile_locations (profile_id, city_slug, is_primary, sort_order)
        SELECT id, city_slug, true, 0 FROM profiles
        WHERE city_slug <> ''
          -- Only profiles with no locations yet: one whose city differs from
          -- its primary location would hit the one-primary index and fail boot.
          AND NOT EXISTS (SELECT 1 FROM profile_locations pl WHERE pl.profile_id = profiles.id)
        ON CONFLICT (profile_id, city_slug) DO NOTHING
      `;
      await ensurePublicationGate(s);
      await s`CREATE INDEX IF NOT EXISTS idx_photos_profile ON photos(profile_id)`;
      await s`CREATE INDEX IF NOT EXISTS idx_profiles_status ON profiles(status)`;
      await s`CREATE INDEX IF NOT EXISTS idx_leads_status ON leads(status)`;
      await s`CREATE INDEX IF NOT EXISTS idx_leads_created ON leads(created_at DESC)`;
      // Re-forwarding a channel post looks the profile up by its source post.
      await s`CREATE INDEX IF NOT EXISTS idx_profiles_source ON profiles(source_chat_id, source_message_id)`;
      // Bounded, repeatable backfill: older rows become dedupe-aware over
      // successive boots without holding a long migration transaction.
      const legacy = await s<({ id: string } & CanonicalProfile)[]>`
        SELECT id, name, age, city_slug, languages, interests, short_intro, bio, height_cm
        FROM profiles WHERE canonical_fingerprint IS NULL LIMIT 5000`;
      for (const profile of legacy) {
        await s`UPDATE profiles SET canonical_fingerprint = ${canonicalProfileFingerprint(profile)}
          WHERE id = ${profile.id} AND canonical_fingerprint IS NULL`;
      }
      const legacyKeys = await s<
        { id: string; source_chat_id: number; source_message_id: number }[]
      >`
        SELECT id, source_chat_id, source_message_id FROM profiles
        WHERE import_idempotency_key IS NULL AND source_chat_id IS NOT NULL
          AND source_message_id IS NOT NULL LIMIT 5000`;
      for (const profile of legacyKeys) {
        await s`UPDATE profiles SET import_idempotency_key = ${`telegram:${profile.source_chat_id}:${profile.source_message_id}`}
          WHERE id = ${profile.id} AND import_idempotency_key IS NULL`;
      }
    })().catch((e) => {
      _schemaReady = null;
      throw e;
    });
    // Contacts written before DATA_KEY was set are sealed in the background:
    // boot and the first request do not wait for it.
    void _schemaReady
      .then(() => sealLeadContacts())
      .catch((e) => console.warn("[db] sealing lead contacts:", e instanceof Error ? e.message : e));
  }
  return _schemaReady;
}

/**
 * Seal lead contacts still stored in the clear and fill their blind index.
 * Idempotent and race-safe: a row is updated only while it still holds the
 * plain value that was read. Does nothing without DATA_KEY. Returns how many
 * rows were sealed.
 */
export async function sealLeadContacts(batch = 500, maxRows = 200_000): Promise<number> {
  if (!DATABASE_URL || !dataKeyReady()) return 0;
  const s = sql();
  let done = 0;
  while (done < maxRows) {
    const rows = await s<{ id: string; method: string; contact: string }[]>`
      SELECT id, method, contact FROM leads
      WHERE contact <> '' AND left(contact, 5) <> 'enc1:'
      ORDER BY created_at LIMIT ${batch}`;
    if (!rows.length) break;
    for (const r of rows) {
      const sealed = sealedContact(r.method, r.contact);
      if (sealed.contact === r.contact) return done; // key vanished mid-run
      await s`
        UPDATE leads SET contact = ${sealed.contact}, contact_key = ${sealed.contact_key}
        WHERE id = ${r.id} AND contact = ${r.contact}`;
      done++;
    }
    if (rows.length < batch) break;
  }
  if (done) console.log(`[db] sealed ${done} lead contact(s) with DATA_KEY`);
  return done;
}

// ---------- Profiles ----------

export async function listProfiles(opts: { onlyPublished?: boolean } = {}): Promise<DBProfile[]> {
  const s = sql();
  await ensureSchema();
  // "Published" means the public catalogue: closed (private) profiles never
  // reach the website, its API or the sitemap. A public profile also needs a
  // recent review: stale or future-dated rows are fail-closed here so every
  // bot and web catalogue consumer shares the same freshness boundary.
  // The published list feeds every catalogue page and bot screen: the raw
  // import post (source_payload, up to 20 KB a profile) is never shown there,
  // so it is not read. The later NULL column wins over the one in *.
  const rows = opts.onlyPublished
    ? await s<DBProfile[]>`
        SELECT *, NULL::jsonb AS source_payload
        FROM profiles
        WHERE status = 'published' AND NOT private AND vhc_profile_compliant(id)
          AND updated_at > now() - ${FRESH_DAYS}::int * interval '1 day'
          AND updated_at <= now()
        ORDER BY (top_until IS NOT NULL AND top_until > now()) DESC,
                 CASE WHEN top_until > now() THEN top_at END DESC NULLS LAST,
                 featured DESC, created_at DESC`
    : await s<DBProfile[]>`SELECT * FROM profiles ORDER BY created_at DESC`;
  return hydrateProfileLocations(rows);
}

/** Published profiles of the closed catalogue (club members only). */
export async function listPrivateProfiles(): Promise<DBProfile[]> {
  const s = sql();
  await ensureSchema();
  const rows = await s<DBProfile[]>`
    SELECT * FROM profiles
    WHERE status = 'published' AND private AND vhc_profile_compliant(id)
      AND updated_at > now() - ${FRESH_DAYS}::int * interval '1 day'
      AND updated_at <= now()
    ORDER BY (top_until IS NOT NULL AND top_until > now()) DESC,
             CASE WHEN top_until > now() THEN top_at END DESC NULLS LAST,
             featured DESC, created_at DESC`;
  return hydrateProfileLocations(rows);
}

export async function listProfileLocations(
  profileIds: string[],
): Promise<Map<string, DBProfileLocation[]>> {
  const out = new Map<string, DBProfileLocation[]>();
  if (!profileIds.length) return out;
  const s = sql();
  await ensureSchema();
  const rows = await s<DBProfileLocation[]>`
    SELECT profile_id::text, city_slug, is_primary, sort_order
    FROM profile_locations
    WHERE profile_id IN ${s(profileIds)}
    ORDER BY profile_id, is_primary DESC, sort_order ASC, city_slug ASC`;
  for (const row of rows) out.set(row.profile_id, [...(out.get(row.profile_id) ?? []), row]);
  return out;
}

async function hydrateProfileLocations(rows: DBProfile[]): Promise<DBProfile[]> {
  const locations = await listProfileLocations(rows.map((profile) => profile.id));
  return rows.map((profile) => ({ ...profile, locations: locations.get(profile.id) ?? [] }));
}

/** Whether a stored photo file belongs to a closed-catalogue profile. */
export async function isPrivatePhotoFile(fileName: string): Promise<boolean> {
  const s = sql();
  await ensureSchema();
  const [row] = await s<{ n: number }[]>`
    SELECT COUNT(*)::int AS n FROM photos ph JOIN profiles p ON p.id = ph.profile_id
    WHERE ph.file_name = ${fileName} AND p.private`;
  return (row?.n ?? 0) > 0;
}

export async function getProfileById(id: string): Promise<DBProfile | null> {
  const s = sql();
  await ensureSchema();
  const [row] = await s<DBProfile[]>`SELECT * FROM profiles WHERE id = ${id} LIMIT 1`;
  if (!row) return null;
  const locations = await listProfileLocations([id]);
  return { ...row, locations: locations.get(id) ?? [] };
}

export type NewProfile = {
  name: string;
  age: number;
  city_slug: string;
  languages: string[];
  interests: string[];
  short_intro: string;
  bio: string;
  height_cm: number | null;
  weight_kg?: number | null;
  bust?: string;
  measurements?: string;
  details?: Array<{ label: string; value: string }>;
  price_from?: number | null;
  price_currency?: string | null;
  price_unit?: string | null;
  availability: Availability;
  travel_available: boolean;
  featured: boolean;
  private?: boolean;
  owner_kind?: OwnerKind | null;
  status: ProfileStatus;
  source_message_id?: number | null;
  source_chat_id?: number | null;
  locations?: ProfileLocationInput[];
  provenance?: ProfileImportProvenance | null;
  idempotencyKey?: string | null;
  /** Stable operator identity for append-only import audit events. */
  auditActor?: string | null;
};

export type ProfileSourceKind = "telegram" | "manual" | "api" | "unknown";

export type ProfileSourcePayload = {
  kind: ProfileSourceKind;
  chatId: number | null;
  messageId: number | null;
  receivedAt: string | null;
  rawText: string | null;
  metadata: Record<string, string | number | boolean | null> | null;
};

export type ProfileImportProvenance = {
  kind: ProfileSourceKind;
  chatId?: number | null;
  messageId?: number | null;
  receivedAt?: string | null;
  rawText?: string | null;
  metadata?: Record<string, string | number | boolean | null> | null;
};

export type ProfileAuditEvent = {
  profileId?: string | null;
  event: string;
  actor?: string | null;
  idempotencyKey?: string | null;
  payload?: Record<string, unknown> | null;
};

type CanonicalProfile = Pick<
  NewProfile,
  "name" | "age" | "city_slug" | "languages" | "interests" | "short_intro" | "bio" | "height_cm"
>;

const CANONICAL_PROFILE_KEYS = [
  "name",
  "age",
  "city_slug",
  "languages",
  "interests",
  "short_intro",
  "bio",
  "height_cm",
] as const;

const canonicalText = (value: string) =>
  value.normalize("NFKC").trim().toLocaleLowerCase("ru-RU").replace(/\s+/g, " ");

const canonicalList = (values: string[]) =>
  [...new Set(values.map(canonicalText).filter(Boolean))].sort((a, b) => a.localeCompare(b, "ru"));

/** Deterministic duplicate key independent of caption formatting and array order. */
export function canonicalProfileFingerprint(p: CanonicalProfile): string {
  return crypto
    .createHash("sha256")
    .update(
      JSON.stringify({
        name: canonicalText(p.name),
        age: p.age,
        city_slug: canonicalText(p.city_slug),
        languages: canonicalList(p.languages),
        interests: canonicalList(p.interests),
        short_intro: canonicalText(p.short_intro),
        bio: canonicalText(p.bio),
        height_cm: p.height_cm,
      }),
    )
    .digest("hex");
}

/** Stable import boundary shared by Telegram, API, and replaying workers. */
export function profileImportIdempotencyKey(
  p: Pick<NewProfile, "idempotencyKey" | "source_chat_id" | "source_message_id">,
): string | null {
  const explicit = p.idempotencyKey?.trim();
  if (explicit && explicit.length <= 200) return explicit;
  if (p.source_chat_id != null && p.source_message_id != null)
    return `telegram:${p.source_chat_id}:${p.source_message_id}`;
  return null;
}

function sourcePayload(p: NewProfile): ProfileSourcePayload | null {
  const provenance = p.provenance;
  if (!provenance) return null;
  return {
    kind: provenance.kind,
    chatId: provenance.chatId ?? p.source_chat_id ?? null,
    messageId: provenance.messageId ?? p.source_message_id ?? null,
    receivedAt: provenance.receivedAt ?? null,
    rawText: provenance.rawText?.slice(0, 20_000) ?? null,
    metadata: provenance.metadata ?? null,
  };
}

function sourceKind(p: NewProfile): ProfileSourceKind | null {
  return p.provenance?.kind ?? (p.source_chat_id != null ? "telegram" : null);
}

function sourceReceivedAt(p: NewProfile): string | null {
  return p.provenance?.receivedAt ?? null;
}

/** Append-only audit boundary for importer/admin integrations. */
export async function recordProfileAuditEvent(event: ProfileAuditEvent): Promise<void> {
  const s = sql();
  await ensureSchema();
  await s`INSERT INTO profile_audit_events ${s({
    profile_id: event.profileId ?? null,
    event: event.event.slice(0, 100),
    actor: (event.actor ?? "system").slice(0, 120),
    idempotency_key: event.idempotencyKey?.slice(0, 200) ?? null,
    payload: s.json((event.payload ?? {}) as never),
  })}`;
}

export type InsertProfileResult = { id: string; created: boolean };

/**
 * Insert a profile exactly once for its import event.
 *
 * The canonical profile fingerprint is retained as an informational index for
 * audit/search, but it is deliberately not an identity key: different models
 * may legitimately share a city, language, age, or description. Duplicate
 * identity is decided by source idempotency, photo evidence, or contacts.
 */
export async function insertProfileResult(p: NewProfile): Promise<InsertProfileResult> {
  const s = sql();
  await ensureSchema();
  const locations = normalizeProfileLocations(p.locations, p.city_slug);
  const idempotencyKey = profileImportIdempotencyKey(p);
  const [row] = await s.begin(async (tx) => {
    if (idempotencyKey) {
      await tx`SELECT pg_advisory_xact_lock(hashtextextended(${idempotencyKey}, 0))`;
      const [existing] = await tx<{ id: string }[]>`
        SELECT id FROM profiles WHERE import_idempotency_key = ${idempotencyKey} LIMIT 1`;
      if (existing) return [{ id: existing.id, created: false }];
    }
    const [created] = await tx<{ id: string }[]>`
      INSERT INTO profiles ${tx({
        name: p.name,
        age: p.age,
        city_slug: locations.find((location) => location.primary)?.citySlug ?? p.city_slug,
        languages: p.languages,
        interests: p.interests,
        short_intro: p.short_intro,
        bio: p.bio,
        height_cm: p.height_cm,
        weight_kg: p.weight_kg ?? null,
        bust: p.bust ?? "",
        measurements: p.measurements ?? "",
        details: tx.json((p.details ?? []) as never),
        availability: p.availability,
        travel_available: p.travel_available,
        featured: p.featured,
        private: p.private ?? false,
        owner_kind: p.owner_kind ?? null,
        status: p.status,
        source_message_id: p.source_message_id ?? null,
        source_chat_id: p.source_chat_id ?? null,
        canonical_fingerprint: canonicalProfileFingerprint(p),
        source_kind: sourceKind(p),
        source_payload: sourcePayload(p),
        source_received_at: sourceReceivedAt(p),
        import_idempotency_key: idempotencyKey,
      })}
      RETURNING id
    `;
    for (const location of locations) {
      await tx`INSERT INTO profile_locations ${tx({
        profile_id: created.id,
        city_slug: location.citySlug,
        is_primary: location.primary,
        sort_order: location.order,
      })}`;
    }
    await tx`INSERT INTO profile_audit_events ${tx({
      profile_id: created.id,
      event: "created",
      actor: (p.auditActor ?? "system").slice(0, 120),
      idempotency_key: idempotencyKey,
      payload: tx.json((sourcePayload(p) ?? {}) as never),
    })}`;
    return [{ id: created.id, created: true }];
  });
  return row;
}

/** Backward-compatible insert API for callers that only need the profile id. */
export async function insertProfile(p: NewProfile): Promise<string> {
  return (await insertProfileResult(p)).id;
}

const EDITABLE = [
  "name",
  "age",
  "city_slug",
  "languages",
  "interests",
  "short_intro",
  "bio",
  "height_cm",
  "weight_kg",
  "bust",
  "measurements",
  "details",
  "price_from",
  "price_currency",
  "price_unit",
  "availability",
  "travel_available",
  "featured",
  "private",
  "owner_kind",
  "status",
  "source_message_id",
  "source_chat_id",
] as const;

async function refreshProfileFingerprint(id: string): Promise<void> {
  const s = sql();
  const [current] = await s<({ id: string } & CanonicalProfile)[]>`
    SELECT id, name, age, city_slug, languages, interests, short_intro, bio, height_cm
    FROM profiles WHERE id = ${id}`;
  if (current)
    await s`UPDATE profiles SET canonical_fingerprint = ${canonicalProfileFingerprint(current)}
      WHERE id = ${id}`;
}

export async function updateProfile(id: string, patch: Partial<NewProfile>): Promise<void> {
  const s = sql();
  await ensureSchema();
  const locations = patch.locations;
  const profilePatch = { ...patch } as Record<string, unknown>;
  if (patch.details) profilePatch.details = s.json(patch.details as never);
  delete profilePatch.locations;
  delete profilePatch.provenance;
  delete profilePatch.idempotencyKey;
  delete profilePatch.auditActor;
  // Location writes also update the legacy city_slug column. Avoid performing
  // a second, non-transactional city update before the location replacement.
  if (locations || patch.city_slug) delete profilePatch.city_slug;
  const cols = Object.keys(profilePatch).filter((k) => (EDITABLE as readonly string[]).includes(k));
  if (cols.length > 0) {
    await s`UPDATE profiles SET ${s(profilePatch, ...cols)}, updated_at = now() WHERE id = ${id}`;
  }
  if (locations) {
    await setProfileLocations(id, locations);
    await refreshProfileFingerprint(id);
  } else if (patch.city_slug) {
    const current = await listProfileLocations([id]);
    const existing = current.get(id) ?? [];
    // A legacy caller changing city_slug must make the new city primary even
    // when that city was already present as a secondary location.
    const next = [
      { citySlug: patch.city_slug, primary: true, order: 0 },
      ...existing
        .filter((location) => location.city_slug !== patch.city_slug)
        .map((location) => ({
          citySlug: location.city_slug,
          primary: false,
          order: location.sort_order + 1,
        })),
    ];
    await setProfileLocations(id, next);
    await refreshProfileFingerprint(id);
  } else if (
    cols.some((column) => (CANONICAL_PROFILE_KEYS as readonly string[]).includes(column))
  ) {
    await refreshProfileFingerprint(id);
  }

  // Telegram intake updates retain the latest source payload and leave a
  // durable operator trail. Manual/admin callers may still record an audit
  // actor, but never clear an existing source payload just because the edit
  // had no new provenance.
  if (patch.provenance) {
    const source = sourcePayload(patch as NewProfile);
    const idempotencyKey = profileImportIdempotencyKey(patch as NewProfile);
    await s`
      UPDATE profiles
      SET source_kind = ${source?.kind ?? null},
          source_payload = ${source ? s.json(source as never) : null},
          source_received_at = ${source?.receivedAt ?? null},
          import_idempotency_key = COALESCE(${idempotencyKey}, import_idempotency_key),
          updated_at = now()
      WHERE id = ${id}
    `;
  }
  if (patch.provenance || patch.auditActor)
    await recordProfileAuditEvent({
      profileId: id,
      event: "updated",
      actor: patch.auditActor ?? "system",
      idempotencyKey: profileImportIdempotencyKey(patch as NewProfile),
      payload: sourcePayload(patch as NewProfile) ?? {},
    });
}

export async function setProfileLocations(
  id: string,
  input: ProfileLocationInput[],
): Promise<void> {
  const locations = normalizeProfileLocations(input, "");
  if (!locations.length) throw new Error("PROFILE_LOCATION_REQUIRED");
  const s = sql();
  await ensureSchema();
  await s.begin(async (tx) => {
    await tx`SELECT pg_advisory_xact_lock(hashtextextended(${id}, 0))`;
    await tx`DELETE FROM profile_locations WHERE profile_id = ${id}`;
    for (const location of locations) {
      await tx`INSERT INTO profile_locations ${tx({
        profile_id: id,
        city_slug: location.citySlug,
        is_primary: location.primary,
        sort_order: location.order,
      })}`;
    }
    const primary = locations.find((location) => location.primary)!;
    await tx`UPDATE profiles SET city_slug = ${primary.citySlug}, updated_at = now() WHERE id = ${id}`;
  });
}

/**
 * Raise a profile to the top for `days` (it becomes the first one listed), or
 * take it out of the top with `days = 0`.
 */
export async function setProfileTop(id: string, days: number): Promise<void> {
  const s = sql();
  await ensureSchema();
  if (days > 0) {
    await s`
      UPDATE profiles
      SET top_at = now(), top_until = now() + ${days}::float8 * interval '1 day', updated_at = now()
      WHERE id = ${id}`;
  } else {
    await s`UPDATE profiles SET top_at = NULL, top_until = NULL, updated_at = now() WHERE id = ${id}`;
  }
}

/** Remember the channel post announcing a profile (never posted twice); null forgets it. */
export async function setChannelMessage(id: string, messageId: number | null): Promise<void> {
  const s = sql();
  await ensureSchema();
  await s`UPDATE profiles SET channel_message_id = ${messageId} WHERE id = ${id}`;
}

// While a channel post is being sent, channel_message_id holds a claim: minus
// the Unix second it was taken (see announceProfile). A claim older than this
// (the process died while posting) may be taken again.
const CHANNEL_CLAIM_STALE_SECONDS = 300;

/** Take the right to post this profile; the claim value, or null if taken. */
export async function claimChannelPost(id: string): Promise<number | null> {
  const now = Math.floor(Date.now() / 1000);
  await ensureSchema();
  const [row] = await sql()<{ id: string }[]>`
    UPDATE profiles SET channel_message_id = ${-now}
    WHERE id = ${id} AND status = 'published' AND NOT private AND vhc_profile_compliant(id)
      AND updated_at > now() - ${FRESH_DAYS}::int * interval '1 day'
      AND updated_at <= now()
      AND (channel_message_id IS NULL
        OR (channel_message_id < 0 AND channel_message_id > ${-(now - CHANNEL_CLAIM_STALE_SECONDS)}))
    RETURNING id`;
  return row ? -now : null;
}

export async function releaseChannelPost(id: string, claim: number): Promise<void> {
  await sql()`UPDATE profiles SET channel_message_id = NULL
    WHERE id = ${id} AND channel_message_id = ${claim}`.catch(() => {});
}

/** Store the sent post's id unless the profile stopped being public meanwhile. */
export async function confirmChannelPost(
  id: string,
  claim: number,
  messageId: number,
): Promise<boolean> {
  const [row] = await sql()<{ id: string }[]>`
    UPDATE profiles SET channel_message_id = ${messageId}
    WHERE id = ${id} AND channel_message_id = ${claim} AND status = 'published' AND NOT private
      AND vhc_profile_compliant(id) AND updated_at > now() - ${FRESH_DAYS}::int * interval '1 day'
      AND updated_at <= now()
    RETURNING id`;
  if (row) return true;
  await releaseChannelPost(id, claim);
  return false;
}

/** A profile previously imported from this channel post, if any. */
export async function findProfileBySource(
  chatId: number,
  messageId: number,
): Promise<DBProfile | null> {
  const s = sql();
  await ensureSchema();
  const [row] = await s<DBProfile[]>`
    SELECT * FROM profiles
    WHERE source_chat_id = ${chatId} AND source_message_id = ${messageId}
    LIMIT 1`;
  return row ?? null;
}

/** Find an imported profile by the stable source event key.
 *
 * For a single Telegram post this is `chatId:messageId`; for an album it is
 * `chatId:mediaGroupId`. The latter is important because Telegram can deliver
 * only a different item of the same forwarded album on a retry.
 */
export async function findProfileByImportKey(key: string): Promise<DBProfile | null> {
  const normalized = key.trim();
  if (!normalized) return null;
  const s = sql();
  await ensureSchema();
  const [row] = await s<DBProfile[]>`
    SELECT * FROM profiles
    WHERE import_idempotency_key = ${normalized}
    LIMIT 1`;
  return row ?? null;
}

/**
 * Legacy compatibility lookup.
 *
 * Textual profile fields are intentionally not duplicate evidence. The same
 * city, languages, age, name, and description can belong to different people,
 * so this function no longer returns a match from those fields. Source-event
 * idempotency is handled by `profileImportIdempotencyKey`; photo and contact
 * evidence are handled by their dedicated trust pipelines.
 */
export async function findDuplicateProfile(
  p: Pick<
    NewProfile,
    "name" | "age" | "city_slug" | "languages" | "interests" | "short_intro" | "bio" | "height_cm"
  >,
): Promise<DBProfile | null> {
  void p;
  return null;
}

/**
 * Delete a profile (photo rows cascade). Returns the stored file names of its
 * photos so the caller can remove the files from the upload volume.
 */
export async function deleteProfile(id: string): Promise<string[]> {
  const s = sql();
  await ensureSchema();
  const photos = await s<{ file_name: string }[]>`
    SELECT file_name FROM photos WHERE profile_id = ${id}`;
  await s`DELETE FROM profiles WHERE id = ${id}`;
  return photos.map((p) => p.file_name);
}

// ---------- Photos ----------

export async function addPhoto(
  profileId: string,
  fileName: string,
  sortOrder: number,
): Promise<void> {
  const s = sql();
  await ensureSchema();
  await s`INSERT INTO photos ${s({ profile_id: profileId, file_name: fileName, sort_order: sortOrder })}`;
}

/** Remove all photo rows of a profile; returns the stored file names. */
export async function deletePhotosOf(profileId: string): Promise<string[]> {
  const s = sql();
  await ensureSchema();
  const rows = await s<{ file_name: string }[]>`
    DELETE FROM photos WHERE profile_id = ${profileId} RETURNING file_name`;
  return rows.map((r) => r.file_name);
}

export async function listPhotos(profileId: string): Promise<DBPhoto[]> {
  const s = sql();
  await ensureSchema();
  return await s<DBPhoto[]>`
    SELECT * FROM photos WHERE profile_id = ${profileId} ORDER BY sort_order ASC`;
}

export async function listPhotosFor(profileIds: string[]): Promise<DBPhoto[]> {
  if (profileIds.length === 0) return [];
  const s = sql();
  await ensureSchema();
  return await s<DBPhoto[]>`
    SELECT * FROM photos WHERE profile_id IN ${s(profileIds)} ORDER BY sort_order ASC`;
}

export async function getPhotoById(id: string): Promise<DBPhoto | null> {
  const s = sql();
  await ensureSchema();
  const [row] = await s<DBPhoto[]>`SELECT * FROM photos WHERE id = ${id} LIMIT 1`;
  return row ?? null;
}

export async function deletePhoto(id: string): Promise<void> {
  const s = sql();
  await ensureSchema();
  await s`DELETE FROM photos WHERE id = ${id}`;
}

/** Re-number a profile's photos to match the given id order (index = sort_order). */
export async function reorderPhotos(profileId: string, orderedIds: string[]): Promise<void> {
  if (orderedIds.length === 0) return;
  const s = sql();
  await ensureSchema();
  await s.begin(async (tx) => {
    // Appends also take this transaction-scoped lock. Without it, an append
    // can observe a half-reordered gallery and reintroduce duplicate or stale
    // sort_order values after the admin saves a drag-and-drop reorder.
    await tx`SELECT pg_advisory_xact_lock(hashtextextended(${profileId}, 0))`;
    for (let i = 0; i < orderedIds.length; i++) {
      await tx`UPDATE photos SET sort_order = ${i} WHERE id = ${orderedIds[i]} AND profile_id = ${profileId}`;
    }
  });
}

/** Append a photo at the end of a profile's gallery; returns the new photo id. */
export async function appendPhoto(profileId: string, fileName: string): Promise<string> {
  const s = sql();
  await ensureSchema();
  return await s.begin(async (tx) => {
    // MAX()+1 is not safe across concurrent admin requests. PostgreSQL's
    // transaction advisory lock gives every writer for this profile the same
    // serialization point without adding a global lock or a schema constraint
    // that would interfere with the existing reorder transaction.
    await tx`SELECT pg_advisory_xact_lock(hashtextextended(${profileId}, 0))`;
    const [{ next }] = await tx<{ next: number }[]>`
      SELECT COALESCE(MAX(sort_order) + 1, 0) AS next FROM photos WHERE profile_id = ${profileId}`;
    const [row] = await tx<{ id: string }[]>`
      INSERT INTO photos ${tx({ profile_id: profileId, file_name: fileName, sort_order: next })}
      RETURNING id`;
    return row.id;
  });
}

// ---------- Settings ----------

// Every page render reads the settings (contacts, texts) more than once. They
// change only through setSetting() in this same process, so a short in-memory
// copy is safe: it is dropped on every write and expires on its own anyway.
// Held on globalThis because the bot and the pages load separate copies of
// this module, and an edit in the bot must reach the site at once.
const SETTINGS_TTL_MS = 30_000;
type SettingsCache = { at: number; value: Promise<Record<string, string>> } | null;
const cacheHolder = globalThis as typeof globalThis & { __trumpCurvesSettings?: SettingsCache };

/** Forget the settings copy here and in the other server processes. */
function dropSettingsCache(): void {
  cacheHolder.__trumpCurvesSettings = null;
  broadcast("settings-changed");
}
onBroadcast("settings-changed", () => {
  cacheHolder.__trumpCurvesSettings = null;
});

export async function getSettings(): Promise<Record<string, string>> {
  const cached = cacheHolder.__trumpCurvesSettings;
  if (cached && Date.now() - cached.at < SETTINGS_TTL_MS) {
    return { ...(await cached.value) };
  }
  const s = sql();
  const value = (async () => {
    await ensureSchema();
    const rows = await s<{ key: string; value: string }[]>`SELECT key, value FROM settings`;
    return Object.fromEntries(rows.map((r) => [r.key, r.value]));
  })();
  const entry = { at: Date.now(), value };
  cacheHolder.__trumpCurvesSettings = entry;
  value.catch(() => {
    if (cacheHolder.__trumpCurvesSettings === entry) cacheHolder.__trumpCurvesSettings = null;
  });
  return { ...(await value) };
}

export async function setSetting(key: string, value: string): Promise<void> {
  const s = sql();
  await ensureSchema();
  await s`
    INSERT INTO settings ${s({ key, value })}
    ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()`;
  dropSettingsCache();
}

/**
 * Set `key` to `value` unless it already holds it; true only for the caller
 * that changed it. Lets a once-a-day job claim its day atomically, so two
 * instances ticking together (a deploy overlap) do not both send.
 */
export async function claimSetting(key: string, value: string): Promise<boolean> {
  const s = sql();
  await ensureSchema();
  const rows = await s`
    INSERT INTO settings ${s({ key, value })}
    ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()
    WHERE settings.value IS DISTINCT FROM EXCLUDED.value
    RETURNING key`;
  dropSettingsCache();
  return rows.length > 0;
}

export type SettingAuditRow = {
  id: string;
  setting_key: string;
  before_value: string | null;
  after_value: string;
  actor: string;
  reason: string;
  created_at: string;
};

/** Owner/admin mutations use this wrapper so the last change can be recovered safely. */
export async function setSettingWithAudit(
  key: string,
  value: string,
  actor: string,
  reason: string,
): Promise<void> {
  const cleanKey = key.trim();
  const cleanActor = actor.trim();
  const cleanReason = reason.trim();
  if (!cleanKey || !cleanActor || !cleanReason) throw new Error("invalid settings audit input");
  const s = sql();
  await ensureSchema();
  await s.begin(async (tx) => {
    const [current] = await tx<{ value: string }[]>`
      SELECT value FROM settings WHERE key = ${cleanKey} FOR UPDATE`;
    if ((current?.value ?? "") === value) return;
    await tx`
      INSERT INTO settings (key, value) VALUES (${cleanKey}, ${value})
      ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()`;
    await tx`
      INSERT INTO settings_audit (setting_key, before_value, after_value, actor, reason)
      VALUES (${cleanKey}, ${current?.value ?? null}, ${value}, ${cleanActor}, ${cleanReason})`;
  });
  dropSettingsCache();
}

export async function listSettingAudit(limit = 50): Promise<SettingAuditRow[]> {
  const safeLimit = Math.max(1, Math.min(200, Math.trunc(limit)));
  const s = sql();
  await ensureSchema();
  return s<SettingAuditRow[]>`
    SELECT id::text, setting_key, before_value, after_value, actor, reason, created_at::text
    FROM settings_audit ORDER BY created_at DESC, id DESC LIMIT ${safeLimit}`;
}

/** Revert exactly one audit row, only when the current value is still its recorded after-value. */
export async function rollbackSettingAudit(
  id: string,
  actor: string,
  reason: string,
): Promise<{ key: string; value: string | null }> {
  if (!/^\d+$/.test(id)) throw new Error("invalid settings audit id");
  const cleanActor = actor.trim();
  const cleanReason = reason.trim();
  if (!cleanActor || !cleanReason) throw new Error("invalid settings rollback input");
  const s = sql();
  await ensureSchema();
  const result = await s.begin(async (tx) => {
    const [audit] = await tx<SettingAuditRow[]>`
      SELECT id::text, setting_key, before_value, after_value, actor, reason, created_at::text
      FROM settings_audit WHERE id = ${id}::bigint FOR UPDATE`;
    if (!audit) throw new Error("settings audit record not found");
    const [current] = await tx<{ value: string }[]>`
      SELECT value FROM settings WHERE key = ${audit.setting_key} FOR UPDATE`;
    if ((current?.value ?? "") !== audit.after_value)
      throw new Error("setting changed after this audit record; reload before rollback");
    if (audit.before_value === null) {
      await tx`DELETE FROM settings WHERE key = ${audit.setting_key}`;
    } else {
      await tx`
        INSERT INTO settings (key, value) VALUES (${audit.setting_key}, ${audit.before_value})
        ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()`;
    }
    await tx`
      INSERT INTO settings_audit (setting_key, before_value, after_value, actor, reason)
      VALUES (${audit.setting_key}, ${audit.after_value}, ${audit.before_value ?? ""}, ${cleanActor}, ${`rollback:${id}:${cleanReason}`})`;
    return { key: audit.setting_key, value: audit.before_value };
  });
  dropSettingsCache();
  return result;
}

// ---------- Leads (inquiries) ----------

export type NewLead = {
  profile_id?: string | null;
  profile_name?: string | null;
  name: string;
  city: string;
  date?: string | null;
  duration?: string | null;
  language?: string | null;
  method: string;
  contact: string;
  notes?: string | null;
  intent_brief?: ConciergeBrief | null;
  idempotency_key?: string | null;
  locale: string;
  tg_user_id?: number | null;
  tg_username?: string | null;
};

export async function insertLead(l: NewLead): Promise<string> {
  const s = sql();
  await ensureSchema();
  const [row] = await s<{ id: string }[]>`
    INSERT INTO leads ${s({
      profile_id: l.profile_id ?? null,
      profile_name: l.profile_name ?? null,
      name: l.name,
      city: l.city,
      date: l.date ?? null,
      duration: l.duration ?? null,
      language: l.language ?? null,
      method: l.method,
      ...sealedContact(l.method, l.contact),
      notes: l.notes ?? null,
      intent_brief: l.intent_brief ? s.json(l.intent_brief as never) : null,
      idempotency_key: l.idempotency_key?.trim() || null,
      locale: l.locale,
      tg_user_id: l.tg_user_id ?? null,
      tg_username: l.tg_username ?? null,
      status: "new",
    })}
    RETURNING id
  `;
  return row.id;
}

export type InsertLeadResult = { id: string; created: boolean };

/**
 * Insert one inquiry exactly once. The unique partial index is the durable
 * boundary; process-local maps and pre-insert reads are only optimisations.
 */
export async function insertLeadIdempotent(l: NewLead): Promise<InsertLeadResult> {
  const s = sql();
  await ensureSchema();
  const key = l.idempotency_key?.trim() || null;
  if (!key) return { id: await insertLead(l), created: true };
  const [row] = await s<{ id: string }[]>`
    INSERT INTO leads ${s({
      profile_id: l.profile_id ?? null,
      profile_name: l.profile_name ?? null,
      name: l.name,
      city: l.city,
      date: l.date ?? null,
      duration: l.duration ?? null,
      language: l.language ?? null,
      method: l.method,
      ...sealedContact(l.method, l.contact),
      notes: l.notes ?? null,
      intent_brief: l.intent_brief ? s.json(l.intent_brief as never) : null,
      idempotency_key: key,
      locale: l.locale,
      tg_user_id: l.tg_user_id ?? null,
      tg_username: l.tg_username ?? null,
      status: "new",
    })}
    ON CONFLICT (idempotency_key) WHERE idempotency_key IS NOT NULL DO NOTHING
    RETURNING id
  `;
  if (row) return { id: row.id, created: true };
  const [existing] = await s<{ id: string }[]>`
    SELECT id FROM leads WHERE idempotency_key = ${key} LIMIT 1
  `;
  if (!existing) throw new Error("idempotent lead insert did not return a row");
  return { id: existing.id, created: false };
}

/** Find a request that is being retried, without exposing any contact data. */
export async function findRecentDuplicateLead(l: NewLead): Promise<string | null> {
  const s = sql();
  await ensureSchema();
  // A missing Telegram id is not an identity. Treating NULL as a shared
  // sentinel (the old COALESCE(..., 0) comparison) merged unrelated guests
  // who opened the Mini App without signed initData. Only an authenticated
  // Telegram id can make this retry-safe identity comparison.
  const telegramId = l.tg_user_id ?? null;
  if (telegramId === null) return null;
  const rows = await s<{ id: string; contact: string }[]>`
    SELECT id, contact FROM leads
    WHERE created_at > now() - interval '10 minutes'
      AND profile_id IS NOT DISTINCT FROM ${l.profile_id ?? null}
      AND lower(trim(name)) = lower(trim(${l.name}))
      AND lower(trim(city)) = lower(trim(${l.city}))
      AND COALESCE(date, '') = COALESCE(${l.date ?? null}, '')
      AND COALESCE(duration, '') = COALESCE(${l.duration ?? null}, '')
      AND COALESCE(language, '') = COALESCE(${l.language ?? null}, '')
      AND method = ${l.method}
      AND COALESCE(notes, '') = COALESCE(${l.notes ?? null}, '')
      AND COALESCE(intent_brief, '{}'::jsonb) = COALESCE(${l.intent_brief ? s.json(l.intent_brief as never) : null}, '{}'::jsonb)
      AND tg_user_id = ${telegramId}
    ORDER BY created_at DESC
    LIMIT 20`;
  // The contact may be sealed (random IV per write), so it is compared here,
  // after the driver opened it, not in SQL.
  const same = (c: string) => c.trim().toLowerCase() === l.contact.trim().toLowerCase();
  return rows.find((r) => same(r.contact))?.id ?? null;
}

/** The client card a request belongs to (null until the CRM linked it). */
export async function leadClientId(leadId: string): Promise<string | null> {
  const s = sql();
  await ensureSchema();
  const [row] = await s<{ client_id: string | null }[]>`
    SELECT client_id FROM leads WHERE id = ${leadId}`;
  return row?.client_id ?? null;
}

export async function listLeads(limit = 200): Promise<DBLead[]> {
  const s = sql();
  await ensureSchema();
  const rows = await s<DBLead[]>`SELECT * FROM leads ORDER BY created_at DESC LIMIT ${limit}`;
  return rows.map((row) => ({
    ...row,
    intent_brief: normalizeConciergeBrief(row.intent_brief),
  }));
}

export async function updateLeadStatus(
  id: string,
  status: LeadStatus,
  outcome: LeadOutcome = "done",
): Promise<boolean> {
  const s = sql();
  await ensureSchema();
  const o = status === "closed" ? outcome : null;
  // Conditional on the old status, so of two managers pressing the same
  // button at once exactly one sees `true` and tells the guest.
  const changed = await s`
    UPDATE leads
    SET status = ${status}, outcome = ${o},
        closed_at = ${status === "closed" ? s`now()` : null}
    WHERE id = ${id} AND status IS DISTINCT FROM ${status}
    RETURNING id`;
  if (changed.length) return true;
  await s`UPDATE leads SET outcome = ${o} WHERE id = ${id} AND outcome IS DISTINCT FROM ${o}`;
  return false;
}

/** Only a fell-through request keeps a reason. */
export async function setLeadLossReason(id: string, reason: string | null): Promise<boolean> {
  const s = sql();
  await ensureSchema();
  const rows = await s`
    UPDATE leads SET loss_reason = ${reason}
    WHERE id = ${id} AND status = 'closed' AND outcome = 'lost'
    RETURNING id`;
  return rows.length > 0;
}

export async function getLeadById(id: string): Promise<DBLead | null> {
  const s = sql();
  await ensureSchema();
  const [row] = await s<DBLead[]>`SELECT * FROM leads WHERE id = ${id} LIMIT 1`;
  return row ?? null;
}

export async function deleteLead(id: string): Promise<void> {
  const s = sql();
  await ensureSchema();
  await s`DELETE FROM leads WHERE id = ${id}`;
}

/**
 * Delete leads closed more than `days` ago. Returns how many were removed.
 * Age counts from the close (closed_at; for leads closed before that column
 * existed, the latest status change, else when it was sent). Leads with
 * recorded agency revenue stay: deleting them would take the revenue out of
 * the marketing reports.
 */
export async function purgeClosedLeads(days: number): Promise<number> {
  const s = sql();
  await ensureSchema();
  const present = await s<{ name: string }[]>`
    SELECT c.relname AS name FROM pg_class c
    JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = current_schema()
      AND c.relname IN ('lead_status_log', 'mkt_booking_financials')`;
  const has = new Set(present.map((row) => row.name));
  const cutoff = s`now() - make_interval(days => ${days}::int)`;
  const rows = await s`
    DELETE FROM leads l
    WHERE l.status = 'closed'
      AND COALESCE(l.closed_at, l.created_at) < ${cutoff}
      ${
        has.has("lead_status_log")
          ? s`AND (l.closed_at IS NOT NULL OR NOT EXISTS (
                SELECT 1 FROM lead_status_log g
                WHERE g.lead_id = l.id AND g.created_at >= ${cutoff}))`
          : s``
      }
      ${
        has.has("mkt_booking_financials")
          ? s`AND NOT EXISTS (SELECT 1 FROM mkt_booking_financials f WHERE f.lead_id = l.id)`
          : s``
      }
    RETURNING l.id
  `;
  return rows.length;
}

/** Aggregate counts for the admin dashboard. */
export async function getStats(): Promise<{
  profilesTotal: number;
  profilesPublished: number;
  profilesDrafts: number;
  leadsTotal: number;
  leadsNew: number;
  leadsNoOutcome: number;
}> {
  const s = sql();
  await ensureSchema();
  const [p] = await s<{ total: number; published: number; drafts: number }[]>`
    SELECT
      COUNT(*)::int AS total,
      COUNT(*) FILTER (WHERE status = 'published')::int AS published,
      COUNT(*) FILTER (WHERE status = 'draft')::int AS drafts
    FROM profiles`;
  // "In progress" past the meeting date (or 5 days old without one): the
  // outcome nobody marked (same rule as the reminder in reminders.ts).
  const [l] = await s<{ total: number; fresh: number; no_outcome: number }[]>`
    SELECT COUNT(*)::int AS total, COUNT(*) FILTER (WHERE status = 'new')::int AS fresh,
      COUNT(*) FILTER (WHERE status = 'in_progress' AND (
        (date ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
          AND date < to_char((now() AT TIME ZONE 'Europe/Moscow')::date, 'YYYY-MM-DD'))
        OR (COALESCE(date, '') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
          AND created_at <= now() - interval '5 days')))::int AS no_outcome
    FROM leads`;
  return {
    profilesTotal: p?.total ?? 0,
    profilesPublished: p?.published ?? 0,
    profilesDrafts: p?.drafts ?? 0,
    leadsTotal: l?.total ?? 0,
    leadsNew: l?.fresh ?? 0,
    leadsNoOutcome: l?.no_outcome ?? 0,
  };
}
