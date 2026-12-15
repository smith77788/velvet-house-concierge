import { dbAvailable, ensureSchema, sql } from "./db";

// Age and consent records. Every published person must be an adult who agreed
// to be published: a manager checks a document and the consent, and the app
// keeps who checked, when and what kind of document — never the document
// itself. Guests see only "18+ confirmed". The database enforces it: without
// both valid records a profile cannot stay published (ensurePublicationGate in
// db.ts), and clearing either record hides the profile everywhere at once.

export const AGE_DOCS = ["passport", "foreign_passport", "id_card", "driver_license"] as const;
export type AgeDoc = (typeof AGE_DOCS)[number];

export const AGE_DOC_LABEL: Record<AgeDoc, string> = {
  passport: "Паспорт",
  foreign_passport: "Загранпаспорт",
  id_card: "ID-карта",
  driver_license: "Водительские права",
};

export type ComplianceRecord = {
  ageCheckedAt: string | null;
  ageCheckedBy: string | null;
  ageDoc: AgeDoc | null;
  ageExpiresAt: string | null;
  ageRevokedAt: string | null;
  consentAt: string | null;
  consentBy: string | null;
  consentExpiresAt: string | null;
  consentRevokedAt: string | null;
};

export const EMPTY_COMPLIANCE: ComplianceRecord = {
  ageCheckedAt: null,
  ageCheckedBy: null,
  ageDoc: null,
  ageExpiresAt: null,
  ageRevokedAt: null,
  consentAt: null,
  consentBy: null,
  consentExpiresAt: null,
  consentRevokedAt: null,
};

let _schema: Promise<void> | null = null;

export function ensureComplianceSchema(): Promise<void> {
  if (!_schema) {
    const s = sql();
    _schema = (async () => {
      await ensureSchema();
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
    })().catch((e) => {
      _schema = null;
      throw e;
    });
  }
  return _schema;
}

type Row = {
  profile_id: string;
  age_checked_at: Date | null;
  age_checked_by: string | null;
  age_doc: string | null;
  age_expires_at: Date | null;
  age_revoked_at: Date | null;
  consent_at: Date | null;
  consent_by: string | null;
  consent_expires_at: Date | null;
  consent_revoked_at: Date | null;
};

const iso = (d: Date | null) => (d ? new Date(d).toISOString() : null);

function mapRow(r: Row): ComplianceRecord {
  return {
    ageCheckedAt: iso(r.age_checked_at),
    ageCheckedBy: r.age_checked_by,
    ageDoc: (AGE_DOCS as readonly string[]).includes(r.age_doc ?? "")
      ? (r.age_doc as AgeDoc)
      : null,
    ageExpiresAt: iso(r.age_expires_at),
    ageRevokedAt: iso(r.age_revoked_at),
    consentAt: iso(r.consent_at),
    consentBy: r.consent_by,
    consentExpiresAt: iso(r.consent_expires_at),
    consentRevokedAt: iso(r.consent_revoked_at),
  };
}

export async function complianceFor(profileIds: string[]): Promise<Map<string, ComplianceRecord>> {
  const out = new Map<string, ComplianceRecord>();
  if (!profileIds.length || !dbAvailable()) return out;
  await ensureComplianceSchema();
  const rows = await sql()<Row[]>`
    SELECT * FROM profile_compliance WHERE profile_id IN ${sql()(profileIds)}`;
  for (const r of rows) out.set(r.profile_id, mapRow(r));
  return out;
}

/** Record (doc set) or clear (doc null) that a manager checked the age by a document. */
export async function setAgeCheck(
  profileId: string,
  doc: AgeDoc | null,
  by: string,
): Promise<void> {
  await ensureComplianceSchema();
  await sql()`
    INSERT INTO profile_compliance ${sql()({
      profile_id: profileId,
      age_checked_at: doc ? new Date() : null,
      age_checked_by: doc ? by : null,
      age_doc: doc,
      age_expires_at: doc ? new Date(Date.now() + 180 * 86_400_000) : null,
      age_revoked_at: doc ? null : new Date(),
    })}
    ON CONFLICT (profile_id) DO UPDATE SET
      age_checked_at = EXCLUDED.age_checked_at, age_checked_by = EXCLUDED.age_checked_by,
      age_doc = EXCLUDED.age_doc, age_expires_at = EXCLUDED.age_expires_at,
      age_revoked_at = EXCLUDED.age_revoked_at, updated_at = now()`;
  // The database hid the profile already (publication gate in db.ts); also
  // take its post out of the info channel right away.
  if (!doc) await retractHeldPost(profileId);
}

async function retractHeldPost(profileId: string): Promise<void> {
  try {
    const { retractAnnouncement } = await import("./channel");
    await retractAnnouncement(profileId);
  } catch (e) {
    console.error("[compliance] channel retract failed:", (e as Error).message);
  }
}

/** Record or clear the person's consent to be published. */
export async function setConsent(profileId: string, on: boolean, by: string): Promise<void> {
  await ensureComplianceSchema();
  await sql()`
    INSERT INTO profile_compliance ${sql()({
      profile_id: profileId,
      consent_at: on ? new Date() : null,
      consent_by: on ? by : null,
      consent_expires_at: on ? new Date(Date.now() + 180 * 86_400_000) : null,
      consent_revoked_at: on ? null : new Date(),
    })}
    ON CONFLICT (profile_id) DO UPDATE SET
      consent_at = EXCLUDED.consent_at, consent_by = EXCLUDED.consent_by,
      consent_expires_at = EXCLUDED.consent_expires_at,
      consent_revoked_at = EXCLUDED.consent_revoked_at, updated_at = now()`;
  if (!on) await retractHeldPost(profileId);
}

export type ComplianceOverviewRow = ComplianceRecord & {
  profileId: string;
  name: string;
  city: string;
  status: string;
  /** Hidden by the 18+/consent gate: returns to the site once both records are valid. */
  onHold: boolean;
  lastVideoAt: string | null;
};

/** Every profile with its records, unchecked published ones first. */
export async function complianceOverview(): Promise<ComplianceOverviewRow[]> {
  if (!dbAvailable()) return [];
  await ensureComplianceSchema();
  const { ensureVideoCheckSchema } = await import("./video-check");
  await ensureVideoCheckSchema();
  const rows = await sql()<
    (Row & {
      id: string;
      name: string;
      city_slug: string;
      status: string;
      on_hold: boolean;
      last_video: Date | null;
    })[]
  >`
    SELECT p.id, p.name, p.city_slug, p.status, c.*,
      (p.compliance_hold_at IS NOT NULL) AS on_hold,
      (SELECT max(v.reviewed_at) FROM profile_video_checks v
        WHERE v.profile_id = p.id AND v.status = 'approved') AS last_video
    FROM profiles p LEFT JOIN profile_compliance c ON c.profile_id = p.id
    ORDER BY (p.status = 'published' OR p.compliance_hold_at IS NOT NULL) DESC,
      (c.age_checked_at IS NOT NULL AND c.consent_at IS NOT NULL) ASC, p.name`;
  return rows.map((r) => ({
    ...(r.profile_id ? mapRow(r) : EMPTY_COMPLIANCE),
    profileId: r.id,
    name: r.name,
    city: r.city_slug,
    status: r.status,
    onHold: !!r.on_hold,
    lastVideoAt: iso(r.last_video),
  }));
}

/**
 * Record both checks for many profiles at once: the manager saw an 18+
 * document of the given kind and the person's consent for each of them.
 * Profiles the gate was holding return to the site by themselves (trigger in
 * db.ts). Returns how many profiles were recorded.
 */
export async function confirmComplianceMany(
  profileIds: string[],
  doc: AgeDoc,
  by: string,
): Promise<number> {
  const ids = [...new Set(profileIds)];
  if (!ids.length) return 0;
  await ensureComplianceSchema();
  const now = new Date();
  const expires = new Date(now.getTime() + 180 * 86_400_000);
  const rows = ids.map((profileId) => ({
    profile_id: profileId,
    age_checked_at: now,
    age_checked_by: by,
    age_doc: doc,
    age_expires_at: expires,
    age_revoked_at: null,
    consent_at: now,
    consent_by: by,
    consent_expires_at: expires,
    consent_revoked_at: null,
  }));
  const done = await sql()<{ profile_id: string }[]>`
    INSERT INTO profile_compliance ${sql()(rows)}
    ON CONFLICT (profile_id) DO UPDATE SET
      age_checked_at = EXCLUDED.age_checked_at, age_checked_by = EXCLUDED.age_checked_by,
      age_doc = EXCLUDED.age_doc, age_expires_at = EXCLUDED.age_expires_at,
      age_revoked_at = NULL,
      consent_at = EXCLUDED.consent_at, consent_by = EXCLUDED.consent_by,
      consent_expires_at = EXCLUDED.consent_expires_at,
      consent_revoked_at = NULL, updated_at = now()
    RETURNING profile_id`;
  return done.length;
}
