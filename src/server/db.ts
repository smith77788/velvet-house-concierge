import postgres from "postgres";

// Postgres data layer (Railway Postgres). Lazy singleton connection.
// When DATABASE_URL is unset (e.g. local dev without a DB) the app falls back
// to placeholder profiles — see src/lib/profiles.data.ts consumers.

export type Availability = "available" | "limited" | "unavailable";
export type ProfileStatus = "draft" | "published";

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
  availability: Availability;
  travel_available: boolean;
  featured: boolean;
  status: ProfileStatus;
  source_message_id: number | null;
  created_at: string;
  updated_at: string;
};

export type DBPhoto = {
  id: string;
  profile_id: string;
  file_name: string;
  sort_order: number;
};

const DATABASE_URL = process.env.DATABASE_URL;

let _sql: ReturnType<typeof postgres> | null = null;
let _schemaReady: Promise<void> | null = null;

export function dbAvailable(): boolean {
  return !!DATABASE_URL;
}

export function sql() {
  if (!DATABASE_URL) throw new Error("DATABASE_URL is not set");
  if (!_sql) {
    _sql = postgres(DATABASE_URL, {
      max: 5,
      idle_timeout: 20,
      // Railway internal Postgres requires no SSL; external needs it. Auto: on
      // when the host looks external.
      ssl: /proxy\.rlwy\.net|\.railway\.app|sslmode=require/.test(DATABASE_URL)
        ? "require"
        : undefined,
    });
  }
  return _sql;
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
      await s`CREATE INDEX IF NOT EXISTS idx_photos_profile ON photos(profile_id)`;
      await s`CREATE INDEX IF NOT EXISTS idx_profiles_status ON profiles(status)`;
    })().catch((e) => {
      _schemaReady = null;
      throw e;
    });
  }
  return _schemaReady;
}

// ---------- Profiles ----------

export async function listProfiles(opts: { onlyPublished?: boolean } = {}): Promise<DBProfile[]> {
  const s = sql();
  await ensureSchema();
  const rows = opts.onlyPublished
    ? await s<DBProfile[]>`
        SELECT * FROM profiles WHERE status = 'published'
        ORDER BY featured DESC, created_at DESC`
    : await s<DBProfile[]>`SELECT * FROM profiles ORDER BY created_at DESC`;
  return rows;
}

export async function getProfileById(id: string): Promise<DBProfile | null> {
  const s = sql();
  await ensureSchema();
  const [row] = await s<DBProfile[]>`SELECT * FROM profiles WHERE id = ${id} LIMIT 1`;
  return row ?? null;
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
  availability: Availability;
  travel_available: boolean;
  featured: boolean;
  status: ProfileStatus;
  source_message_id?: number | null;
};

export async function insertProfile(p: NewProfile): Promise<string> {
  const s = sql();
  await ensureSchema();
  const [row] = await s<{ id: string }[]>`
    INSERT INTO profiles ${s({
      name: p.name,
      age: p.age,
      city_slug: p.city_slug,
      languages: p.languages,
      interests: p.interests,
      short_intro: p.short_intro,
      bio: p.bio,
      height_cm: p.height_cm,
      availability: p.availability,
      travel_available: p.travel_available,
      featured: p.featured,
      status: p.status,
      source_message_id: p.source_message_id ?? null,
    })}
    RETURNING id
  `;
  return row.id;
}

const EDITABLE = [
  "name", "age", "city_slug", "languages", "interests", "short_intro",
  "bio", "height_cm", "availability", "travel_available", "featured", "status",
] as const;

export async function updateProfile(id: string, patch: Partial<NewProfile>): Promise<void> {
  const s = sql();
  await ensureSchema();
  const cols = Object.keys(patch).filter((k) => (EDITABLE as readonly string[]).includes(k));
  if (cols.length === 0) return;
  await s`UPDATE profiles SET ${s(patch as Record<string, unknown>, ...cols)}, updated_at = now() WHERE id = ${id}`;
}

export async function deleteProfile(id: string): Promise<void> {
  const s = sql();
  await ensureSchema();
  await s`DELETE FROM profiles WHERE id = ${id}`;
}

// ---------- Photos ----------

export async function addPhoto(profileId: string, fileName: string, sortOrder: number): Promise<void> {
  const s = sql();
  await ensureSchema();
  await s`INSERT INTO photos ${s({ profile_id: profileId, file_name: fileName, sort_order: sortOrder })}`;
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

// ---------- Settings ----------

export async function getSettings(): Promise<Record<string, string>> {
  const s = sql();
  await ensureSchema();
  const rows = await s<{ key: string; value: string }[]>`SELECT key, value FROM settings`;
  return Object.fromEntries(rows.map((r) => [r.key, r.value]));
}

export async function setSetting(key: string, value: string): Promise<void> {
  const s = sql();
  await ensureSchema();
  await s`
    INSERT INTO settings ${s({ key, value })}
    ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()`;
}
