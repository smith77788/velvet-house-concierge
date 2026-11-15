import { dbAvailable, ensureSchema, sql } from "./db";
import { ensureCrmSchema } from "./crm";
import { ensureFeatureFlagSchema } from "./feature-flags";

export type AdminAuditSource =
  "profile" | "crm" | "feature_flag" | "trust" | "marketing" | "settings";

export type AdminAuditEvent = {
  id: string;
  source: AdminAuditSource;
  action: string;
  actor: string;
  entityId: string | null;
  detail: string;
  at: string;
};

function redactDetail(value: unknown): string {
  return String(value ?? "")
    .replace(/\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/gi, "[email]")
    .replace(/@[a-z0-9_]{3,}/gi, "[@user]")
    .replace(/(?<!\w)(?:\+\d[\d\s().-]{7,}\d|\d{2,}[\s().-]+\d{2,}[\d\s().-]*\d)(?!\w)/g, "[phone]")
    .replace(/\b\d{8,}\b/g, "[id]")
    .slice(0, 240);
}

export function redactAdminAuditDetail(value: unknown): string {
  return redactDetail(value);
}

type AuditRow = {
  id: string;
  action: string;
  actor: string;
  entity_id: string | null;
  detail: unknown;
  at: string | Date;
};

function mapRows(source: AdminAuditSource, rows: AuditRow[]): AdminAuditEvent[] {
  return rows.map((row) => ({
    id: `${source}:${row.id}`,
    source,
    action: row.action,
    actor: redactDetail(row.actor) || "system",
    entityId: row.entity_id,
    detail: redactDetail(row.detail),
    at: new Date(row.at).toISOString(),
  }));
}

export async function listUnifiedAudit(limit = 200): Promise<AdminAuditEvent[]> {
  if (!dbAvailable()) return [];
  const safeLimit = Math.max(1, Math.min(500, Math.trunc(limit)));
  await Promise.all([ensureSchema(), ensureCrmSchema(), ensureFeatureFlagSchema()]);
  const database = sql();
  const [profiles, crm, flags, trustTables, settings] = await Promise.all([
    database<AuditRow[]>`
      SELECT id::text, event AS action, actor, profile_id::text AS entity_id,
             event AS detail, created_at AS at
      FROM profile_audit_events
      ORDER BY created_at DESC LIMIT ${safeLimit}`,
    database<AuditRow[]>`
      SELECT id::text, action, actor, NULL::text AS entity_id,
             details AS detail, created_at AS at
      FROM crm_audit
      ORDER BY created_at DESC LIMIT ${safeLimit}`,
    database<AuditRow[]>`
      SELECT id::text, action, actor, key AS entity_id,
             reason AS detail, at
      FROM feature_flag_audit
      ORDER BY at DESC LIMIT ${safeLimit}`,
    database<{ trust: string | null; marketing: string | null }[]>`
      SELECT to_regclass('public.trust_audit') AS trust, to_regclass('public.mkt_audit') AS marketing`,
    // Settings: prices, texts, switches. Only the key and the stated reason, never
    // the values: a text or a payment detail may carry contacts.
    database<AuditRow[]>`
      SELECT id::text,
             CASE WHEN before_value IS NULL THEN 'Настройка задана' ELSE 'Настройка изменена' END
               AS action,
             actor, setting_key AS entity_id, reason AS detail, created_at AS at
      FROM settings_audit
      ORDER BY created_at DESC, id DESC LIMIT ${safeLimit}`,
  ]);
  const trust = trustTables[0]?.trust
    ? await database<AuditRow[]>`
        SELECT id::text, action, 'operator' AS actor, profile_id::text AS entity_id,
               COALESCE(decision_code, '') AS detail, created_at AS at
        FROM trust_audit
        ORDER BY created_at DESC LIMIT ${safeLimit}`
    : [];
  const marketing = trustTables[0]?.marketing
    ? await database<AuditRow[]>`
        SELECT id::text, action, actor, entity_id, (entity || ' ' || reason) AS detail, created_at AS at
        FROM mkt_audit
        ORDER BY created_at DESC LIMIT ${safeLimit}`
    : [];
  return [
    ...mapRows("profile", profiles),
    ...mapRows("crm", crm),
    ...mapRows("feature_flag", flags),
    ...mapRows("trust", trust),
    ...mapRows("marketing", marketing),
    ...mapRows("settings", settings),
  ]
    .sort((a, b) => Date.parse(b.at) - Date.parse(a.at))
    .slice(0, safeLimit);
}
