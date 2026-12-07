import crypto from "node:crypto";
import { getCity } from "@/lib/cities";
import { FRESH_DAYS } from "@/lib/freshness";
import { canView, getAccess, type AccessScope, ALL_CITIES } from "./club";
import { dbAvailable, ensureSchema, sql } from "./db";

export type CuratedCollectionScope = "manual" | AccessScope;

export type CuratedCollectionSummary = {
  id: string;
  title: string;
  description: string;
  scope: CuratedCollectionScope;
  expiresAt: string;
  createdAt: string;
  status: "active" | "revoked";
};

export type CuratedCollectionView = CuratedCollectionSummary & {
  access: "granted" | "required";
  profileIds: string[];
  profiles: Array<{ id: string; name: string; citySlug: string }>;
};

let ready: Promise<void> | null = null;
const TOKEN_BYTES = 24;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function tokenHash(token: string): string {
  return crypto.createHash("sha256").update(token).digest("hex");
}

function iso(value: string | Date): string {
  return new Date(value).toISOString();
}

export function validateCuratedCollectionScope(scope: string): CuratedCollectionScope {
  if (scope === "manual" || scope === ALL_CITIES || !!getCity(scope)) return scope;
  throw new Error("invalid collection scope");
}

const validateScope = validateCuratedCollectionScope;

export function ensureCuratedCollectionSchema(): Promise<void> {
  ready ??= (async () => {
    await ensureSchema();
    const database = sql();
    await database`
      CREATE TABLE IF NOT EXISTS curated_collections (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        token_hash TEXT NOT NULL UNIQUE,
        title TEXT NOT NULL,
        description TEXT NOT NULL DEFAULT '',
        scope TEXT NOT NULL DEFAULT 'manual',
        expires_at TIMESTAMPTZ NOT NULL,
        status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'revoked')),
        created_by BIGINT,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now()
      )
    `;
    await database`
      CREATE TABLE IF NOT EXISTS curated_collection_items (
        collection_id UUID NOT NULL REFERENCES curated_collections(id) ON DELETE CASCADE,
        profile_id UUID NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
        position INT NOT NULL DEFAULT 0,
        PRIMARY KEY (collection_id, profile_id)
      )
    `;
    await database`
      CREATE TABLE IF NOT EXISTS curated_collection_grants (
        collection_id UUID NOT NULL REFERENCES curated_collections(id) ON DELETE CASCADE,
        tg_user_id BIGINT NOT NULL,
        expires_at TIMESTAMPTZ NOT NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        PRIMARY KEY (collection_id, tg_user_id)
      )
    `;
    await database`CREATE INDEX IF NOT EXISTS idx_curated_collection_expiry ON curated_collections(status, expires_at)`;
    await database`CREATE INDEX IF NOT EXISTS idx_curated_collection_grant_user ON curated_collection_grants(tg_user_id, expires_at)`;
  })().catch((error) => {
    ready = null;
    throw error;
  });
  return ready;
}

export async function createCuratedCollection(input: {
  title: string;
  description?: string;
  scope: CuratedCollectionScope;
  expiresAt: string;
  profileIds: readonly string[];
  createdBy: number;
}): Promise<{ collection: CuratedCollectionSummary; token: string }> {
  if (!dbAvailable()) throw new Error("database unavailable");
  const title = input.title.trim().slice(0, 120);
  const description = (input.description ?? "").trim().slice(0, 500);
  if (!title) throw new Error("collection title is required");
  const scope = validateScope(input.scope);
  const expiry = new Date(input.expiresAt);
  if (!Number.isFinite(expiry.getTime()) || expiry.getTime() <= Date.now())
    throw new Error("collection expiry must be in the future");
  if (expiry.getTime() > Date.now() + 90 * 24 * 60 * 60 * 1000)
    throw new Error("collection expiry is too far away");
  const profileIds = [...new Set(input.profileIds)].filter((id) => UUID_RE.test(id)).slice(0, 100);
  if (!profileIds.length) throw new Error("collection needs at least one profile");
  await ensureCuratedCollectionSchema();
  const database = sql();
  const available = await database<{ id: string }[]>`
    SELECT id::text FROM profiles
    WHERE id IN ${database(profileIds)} AND status = 'published'
      AND updated_at > now() - ${FRESH_DAYS}::int * interval '1 day'
      AND updated_at <= now()
    ORDER BY id`;
  const availableIds = available.map((profile) => profile.id);
  if (!availableIds.length) throw new Error("collection needs at least one published profile");
  const token = crypto.randomBytes(TOKEN_BYTES).toString("base64url");
  const collection = await database.begin(async (tx) => {
    const [row] = await tx<
      {
        id: string;
        title: string;
        description: string;
        scope: string;
        expires_at: Date;
        created_at: Date;
        status: "active" | "revoked";
      }[]
    >`
      INSERT INTO curated_collections (token_hash, title, description, scope, expires_at, created_by)
      VALUES (${tokenHash(token)}, ${title}, ${description}, ${scope}, ${expiry}, ${input.createdBy})
      RETURNING id, title, description, scope, expires_at, created_at, status`;
    if (!row) throw new Error("collection was not created");
    for (const [position, profileId] of availableIds.entries()) {
      await tx`INSERT INTO curated_collection_items (collection_id, profile_id, position) VALUES (${row.id}::uuid, ${profileId}::uuid, ${position}) ON CONFLICT DO NOTHING`;
    }
    return row;
  });
  return {
    token,
    collection: {
      id: collection.id,
      title: collection.title,
      description: collection.description,
      scope: validateScope(collection.scope),
      expiresAt: iso(collection.expires_at),
      createdAt: iso(collection.created_at),
      status: collection.status,
    },
  };
}

async function canAccess(
  row: { id: string; scope: string },
  userId: number | null,
  admin: boolean,
): Promise<boolean> {
  if (admin) return true;
  if (!userId) return false;
  const database = sql();
  const [grant] = await database<{ ok: boolean }[]>`
    SELECT true AS ok FROM curated_collection_grants
    WHERE collection_id = ${row.id}::uuid AND tg_user_id = ${userId} AND expires_at > now()
    LIMIT 1`;
  if (grant?.ok) return true;
  if (row.scope === "manual") return false;
  return canView(await getAccess(userId), row.scope);
}

export async function getCuratedCollection(input: {
  token: string;
  userId?: number | null;
  admin?: boolean;
}): Promise<CuratedCollectionView | null> {
  if (!dbAvailable() || !/^[A-Za-z0-9_-]{20,80}$/.test(input.token)) return null;
  await ensureCuratedCollectionSchema();
  const database = sql();
  const [row] = await database<
    {
      id: string;
      title: string;
      description: string;
      scope: string;
      expires_at: Date;
      created_at: Date;
      status: "active" | "revoked";
    }[]
  >`
    SELECT id, title, description, scope, expires_at, created_at, status
    FROM curated_collections
    WHERE token_hash = ${tokenHash(input.token)}
    LIMIT 1`;
  if (!row) return null;
  const summary: CuratedCollectionSummary = {
    id: row.id,
    title: row.title,
    description: row.description,
    scope: validateScope(row.scope),
    expiresAt: iso(row.expires_at),
    createdAt: iso(row.created_at),
    status: row.status,
  };
  if (row.status !== "active" || Date.parse(summary.expiresAt) <= Date.now()) {
    return { ...summary, access: "required", profileIds: [], profiles: [] };
  }
  const access = await canAccess(row, input.userId ?? null, input.admin === true);
  if (!access) return { ...summary, access: "required", profileIds: [], profiles: [] };
  const profiles = await database<{ id: string; name: string; city_slug: string }[]>`
    SELECT p.id::text, p.name, p.city_slug
    FROM curated_collection_items i
    JOIN profiles p ON p.id = i.profile_id
    WHERE i.collection_id = ${row.id}::uuid AND p.status = 'published'
      AND p.updated_at > now() - ${FRESH_DAYS}::int * interval '1 day'
      AND p.updated_at <= now()
    ORDER BY i.position ASC, p.name ASC`;
  return {
    ...summary,
    access: "granted",
    profileIds: profiles.map((profile) => profile.id),
    profiles: profiles.map((profile) => ({
      id: profile.id,
      name: profile.name,
      citySlug: profile.city_slug,
    })),
  };
}

export async function grantCuratedCollection(input: {
  collectionId: string;
  userId: number;
  expiresAt: string;
}): Promise<void> {
  if (!dbAvailable() || !UUID_RE.test(input.collectionId)) throw new Error("invalid collection");
  const expiry = new Date(input.expiresAt);
  if (!Number.isFinite(expiry.getTime()) || expiry.getTime() <= Date.now())
    throw new Error("grant expiry must be in the future");
  await ensureCuratedCollectionSchema();
  await sql()`
    INSERT INTO curated_collection_grants (collection_id, tg_user_id, expires_at)
    VALUES (${input.collectionId}::uuid, ${input.userId}, ${expiry})
    ON CONFLICT (collection_id, tg_user_id) DO UPDATE SET expires_at = EXCLUDED.expires_at`;
}

export async function listCuratedCollections(limit = 50): Promise<CuratedCollectionSummary[]> {
  if (!dbAvailable()) return [];
  await ensureCuratedCollectionSchema();
  const safeLimit = Math.max(1, Math.min(100, Math.floor(limit)));
  const database = sql();
  const rows = await database<
    {
      id: string;
      title: string;
      description: string;
      scope: string;
      expires_at: Date;
      created_at: Date;
      status: "active" | "revoked";
    }[]
  >`
    SELECT id, title, description, scope, expires_at, created_at, status
    FROM curated_collections
    ORDER BY created_at DESC
    LIMIT ${safeLimit}`;
  return rows.map((row) => ({
    id: row.id,
    title: row.title,
    description: row.description,
    scope: validateScope(row.scope),
    expiresAt: iso(row.expires_at),
    createdAt: iso(row.created_at),
    status: row.status,
  }));
}

export async function revokeCuratedCollection(collectionId: string): Promise<void> {
  if (!dbAvailable() || !UUID_RE.test(collectionId)) throw new Error("invalid collection");
  await ensureCuratedCollectionSchema();
  await sql()`
    UPDATE curated_collections
    SET status = 'revoked'
    WHERE id = ${collectionId}::uuid`;
}
