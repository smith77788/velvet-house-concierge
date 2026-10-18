import { dbAvailable, sql } from "../db";
import { ensureCrmSchema } from "../crm";
import { ensureClubSchema } from "../club";
import { ensureAnalyticsSchema } from "../analytics";

// Marketing module tables (mkt_*). Purely additive: nothing here alters an
// existing table, so dropping every mkt_* object rolls the module back
// without touching bookings, payments or the CRM (docs/marketing-module.md).

let _ready: Promise<void> | null = null;

/** Columns the reporting views may expose. A test fails if a view grows past this. */
export const VIEW_COLUMNS: Record<string, readonly string[]> = {
  mkt_v_clients: ["client_id", "city", "locale", "first_seen_on"],
  mkt_v_bookings: ["lead_id", "client_id", "city", "completed", "closed_at", "created_at"],
  mkt_v_access_payments: [
    "ref_id",
    "client_id",
    "kind",
    "paid_at",
    "gross_minor",
    "currency",
    "amount_text",
  ],
};

/** Forget that the schema was created (tests that drop and recreate it). */
export function resetMarketingSchemaCache(): void {
  _ready = null;
}

export function ensureMarketingSchema(): Promise<void> {
  if (!dbAvailable()) return Promise.resolve();
  _ready ??= (async () => {
    await ensureCrmSchema();
    await ensureClubSchema();
    await ensureAnalyticsSchema();
    const s = sql();
    // M1. Sources and channel rules
    await s`
      CREATE TABLE IF NOT EXISTS mkt_sources (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        code TEXT NOT NULL UNIQUE CHECK (code ~ '^[a-z0-9_-]{1,40}$'),
        kind TEXT NOT NULL CHECK (kind IN ('own_channel','bot_link','site_organic','referral','partner','import','manual','unknown')),
        status TEXT NOT NULL DEFAULT 'quarantined' CHECK (status IN ('approved','quarantined','forbidden')),
        countries TEXT[] NOT NULL DEFAULT '{}',
        owner TEXT NOT NULL DEFAULT '',
        note TEXT NOT NULL DEFAULT '',
        created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
      )
    `;
    await s`
      CREATE TABLE IF NOT EXISTS mkt_channel_policies (
        channel TEXT NOT NULL,
        country CHAR(2) NOT NULL,
        status TEXT NOT NULL DEFAULT 'allowed' CHECK (status IN ('allowed','blocked','needs_review')),
        rule_ref TEXT NOT NULL DEFAULT '',
        reviewed_by TEXT,
        reviewed_at TIMESTAMPTZ,
        review_due TIMESTAMPTZ,
        PRIMARY KEY (channel, country)
      )
    `;
    // M2. Identities and merge candidates
    await s`
      CREATE TABLE IF NOT EXISTS mkt_identities (
        id BIGSERIAL PRIMARY KEY,
        client_id UUID NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
        kind TEXT NOT NULL CHECK (kind IN ('tg_user_id','phone','email','username')),
        value_hash BYTEA NOT NULL,
        value_enc BYTEA,
        key_version SMALLINT NOT NULL DEFAULT 1,
        verified BOOLEAN NOT NULL DEFAULT false,
        source_id UUID REFERENCES mkt_sources(id) ON DELETE SET NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        UNIQUE (client_id, kind, value_hash)
      )
    `;
    await s`CREATE UNIQUE INDEX IF NOT EXISTS idx_mkt_identities_verified
      ON mkt_identities(kind, value_hash) WHERE verified`;
    await s`CREATE INDEX IF NOT EXISTS idx_mkt_identities_lookup ON mkt_identities(kind, value_hash)`;
    await s`
      CREATE TABLE IF NOT EXISTS mkt_merge_candidates (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        client_a UUID NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
        client_b UUID NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
        reason TEXT NOT NULL CHECK (reason IN ('phone','email','username')),
        status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','merged','rejected')),
        decided_by TEXT,
        decided_at TIMESTAMPTZ,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        CHECK (client_a < client_b),
        UNIQUE (client_a, client_b, reason)
      )
    `;
    await s`
      CREATE TABLE IF NOT EXISTS mkt_merge_log (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        target_id UUID NOT NULL,
        source_id UUID NOT NULL,
        moved JSONB NOT NULL DEFAULT '{}'::jsonb,
        actor TEXT NOT NULL,
        reverted_at TIMESTAMPTZ,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now()
      )
    `;
    // M3. Consent and the global suppression list
    await s`
      CREATE TABLE IF NOT EXISTS mkt_consent_events (
        id BIGSERIAL PRIMARY KEY,
        client_id UUID REFERENCES clients(id) ON DELETE SET NULL,
        subject_hash BYTEA NOT NULL,
        channel TEXT NOT NULL CHECK (channel IN ('tg_bot','email','sms')),
        purpose TEXT NOT NULL DEFAULT 'marketing',
        action TEXT NOT NULL CHECK (action IN ('granted','withdrawn','reconfirm_needed')),
        text_version TEXT NOT NULL,
        evidence TEXT NOT NULL,
        actor TEXT NOT NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now()
      )
    `;
    await s`CREATE INDEX IF NOT EXISTS idx_mkt_consent_subject
      ON mkt_consent_events(subject_hash, channel, created_at DESC, id DESC)`;
    await s`
      CREATE TABLE IF NOT EXISTS mkt_suppression (
        kind TEXT NOT NULL CHECK (kind IN ('tg_user_id','phone','email')),
        value_hash BYTEA NOT NULL,
        reason TEXT NOT NULL CHECK (reason IN ('withdrawn','bot_blocked','opt_out_button','erased','complaint','minor_suspected','legal','forbidden_source')),
        created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        PRIMARY KEY (kind, value_hash)
      )
    `;
    // M4. Import batches and quarantine
    await s`
      CREATE TABLE IF NOT EXISTS mkt_import_batches (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        source_id UUID REFERENCES mkt_sources(id) ON DELETE SET NULL,
        declared_basis TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'quarantined' CHECK (status IN ('quarantined','approved','rejected','expired')),
        rows_total INT NOT NULL DEFAULT 0,
        rows_suppressed INT NOT NULL DEFAULT 0,
        actor TEXT NOT NULL,
        decided_by TEXT,
        decided_at TIMESTAMPTZ,
        expires_at TIMESTAMPTZ NOT NULL DEFAULT (now() + interval '30 days'),
        created_at TIMESTAMPTZ NOT NULL DEFAULT now()
      )
    `;
    await s`
      CREATE TABLE IF NOT EXISTS mkt_quarantine (
        id BIGSERIAL PRIMARY KEY,
        batch_id UUID NOT NULL REFERENCES mkt_import_batches(id) ON DELETE CASCADE,
        identity_hashes BYTEA[] NOT NULL,
        payload_enc BYTEA NOT NULL,
        key_version SMALLINT NOT NULL DEFAULT 1
      )
    `;
    await s`CREATE INDEX IF NOT EXISTS idx_mkt_quarantine_batch ON mkt_quarantine(batch_id)`;
    // M5. Campaigns, touches, attribution, booking financials
    await s`
      CREATE TABLE IF NOT EXISTS mkt_campaigns (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        code TEXT NOT NULL UNIQUE CHECK (code ~ '^[a-z0-9_-]{1,40}$'),
        name TEXT NOT NULL,
        channel TEXT NOT NULL,
        country CHAR(2) NOT NULL,
        source_id UUID REFERENCES mkt_sources(id) ON DELETE SET NULL,
        budget_minor BIGINT CHECK (budget_minor IS NULL OR budget_minor >= 0),
        currency CHAR(3),
        starts_on DATE,
        ends_on DATE,
        status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','approved','running','stopped')),
        copy_text TEXT NOT NULL DEFAULT '',
        copy_reviewed_by TEXT,
        approved_by TEXT,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
      )
    `;
    await s`
      CREATE TABLE IF NOT EXISTS mkt_campaign_costs (
        id BIGSERIAL PRIMARY KEY,
        campaign_id UUID NOT NULL REFERENCES mkt_campaigns(id) ON DELETE CASCADE,
        spent_on DATE NOT NULL,
        amount_minor BIGINT NOT NULL CHECK (amount_minor >= 0),
        currency CHAR(3) NOT NULL,
        actor TEXT NOT NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now()
      )
    `;
    await s`CREATE INDEX IF NOT EXISTS idx_mkt_costs_campaign ON mkt_campaign_costs(campaign_id)`;
    await s`
      CREATE TABLE IF NOT EXISTS mkt_source_touches (
        id BIGSERIAL PRIMARY KEY,
        client_id UUID NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
        source_id UUID NOT NULL REFERENCES mkt_sources(id) ON DELETE CASCADE,
        campaign_id UUID REFERENCES mkt_campaigns(id) ON DELETE SET NULL,
        surface TEXT NOT NULL CHECK (surface IN ('bot','mini_app','site','import','manual')),
        touched_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        UNIQUE (client_id, source_id, surface, touched_at)
      )
    `;
    await s`CREATE INDEX IF NOT EXISTS idx_mkt_touches_client ON mkt_source_touches(client_id, touched_at)`;
    await s`
      CREATE TABLE IF NOT EXISTS mkt_booking_attributions (
        id BIGSERIAL PRIMARY KEY,
        kind TEXT NOT NULL CHECK (kind IN ('booking','access_payment')),
        ref_id TEXT NOT NULL,
        client_id UUID REFERENCES clients(id) ON DELETE SET NULL,
        model TEXT NOT NULL CHECK (model IN ('first_touch','last_touch')),
        campaign_id UUID REFERENCES mkt_campaigns(id) ON DELETE SET NULL,
        source_id UUID REFERENCES mkt_sources(id) ON DELETE SET NULL,
        completed_at TIMESTAMPTZ NOT NULL,
        gross_minor BIGINT,
        currency CHAR(3),
        computed_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        UNIQUE (kind, ref_id, model)
      )
    `;
    await s`CREATE INDEX IF NOT EXISTS idx_mkt_attr_campaign ON mkt_booking_attributions(campaign_id, model)`;
    await s`
      CREATE TABLE IF NOT EXISTS mkt_booking_financials (
        lead_id UUID PRIMARY KEY REFERENCES leads(id) ON DELETE CASCADE,
        agency_revenue_minor BIGINT NOT NULL CHECK (agency_revenue_minor >= 0),
        currency CHAR(3) NOT NULL,
        actor TEXT NOT NULL,
        updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
      )
    `;
    // M6. Append-only audit. Only the retention sweep may delete expired rows,
    // inside a transaction that sets mkt.retention = 'on'.
    await s`
      CREATE TABLE IF NOT EXISTS mkt_audit (
        id BIGSERIAL PRIMARY KEY,
        actor_id BIGINT,
        actor TEXT NOT NULL,
        action TEXT NOT NULL,
        entity TEXT NOT NULL,
        entity_id TEXT,
        reason TEXT NOT NULL DEFAULT '',
        before_hash TEXT,
        after_hash TEXT,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now()
      )
    `;
    await s`CREATE INDEX IF NOT EXISTS idx_mkt_audit_created ON mkt_audit(created_at DESC)`;
    await s`
      CREATE OR REPLACE FUNCTION mkt_audit_immutable() RETURNS trigger AS $$
      BEGIN
        IF TG_OP = 'DELETE' AND current_setting('mkt.retention', true) = 'on' THEN
          RETURN OLD;
        END IF;
        RAISE EXCEPTION 'mkt_audit is append-only';
      END $$ LANGUAGE plpgsql
    `;
    await s`DROP TRIGGER IF EXISTS mkt_audit_immutable ON mkt_audit`;
    await s`
      CREATE TRIGGER mkt_audit_immutable BEFORE UPDATE OR DELETE ON mkt_audit
      FOR EACH ROW EXECUTE FUNCTION mkt_audit_immutable()
    `;
    // M7. Reporting views: no notes, messages, request text, preferences or
    // which profiles a guest looked at. Reports read only these.
    await s`
      CREATE OR REPLACE VIEW mkt_v_clients AS
      SELECT c.id AS client_id, c.city, c.locale, c.first_seen_at::date AS first_seen_on
      FROM clients c
    `;
    await s`
      CREATE OR REPLACE VIEW mkt_v_bookings AS
      SELECT l.id AS lead_id, l.client_id, l.city,
        (l.status = 'closed' AND l.outcome = 'done') AS completed,
        (SELECT max(g.created_at) FROM lead_status_log g
          WHERE g.lead_id = l.id AND g.status = 'closed') AS closed_at,
        l.created_at
      FROM leads l
    `;
    await s`
      CREATE OR REPLACE VIEW mkt_v_access_payments AS
      SELECT p.id::text AS ref_id, c.id AS client_id, 'stars'::text AS kind,
        p.created_at AS paid_at, p.stars::bigint AS gross_minor, 'XTR'::text AS currency,
        NULL::text AS amount_text
      FROM club_payments p JOIN clients c ON c.tg_user_id = p.tg_user_id
      WHERE p.status = 'paid'
      UNION ALL
      SELECT o.id::text, c.id, 'manual'::text, o.updated_at, NULL::bigint, NULL::text, o.amount
      FROM club_manual_orders o JOIN clients c ON c.tg_user_id = o.tg_user_id
      WHERE o.status = 'paid'
    `;
  })().catch((e) => {
    _ready = null;
    throw e;
  });
  return _ready;
}
