import { getCookie } from "@tanstack/react-start/server";
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import type postgres from "postgres";
import { readSession, SESSION_COOKIE } from "./client-session";
import { dbAvailable, ensureSchema, sql } from "./db";
import { CITIES, LANGUAGES } from "@/lib/cities";
import { verifyInitData, type TgUser } from "@/server/telegram-auth";

/**
 * Concierge memory is deliberately a small allow-list, not a notes field.
 * Values must be useful for matching a future request and must never contain
 * contact details, credentials, payment data, identity documents, or secrets.
 */
export const MEMORY_KINDS = ["city", "language", "date_window", "locale"] as const;
export type ConciergeMemoryKind = (typeof MEMORY_KINDS)[number];
export const MEMORY_RETENTION_DAYS = [7, 30, 90] as const;
export type MemoryRetentionDays = (typeof MEMORY_RETENTION_DAYS)[number];
export const MEMORY_CONSENT_VERSION = "concierge-memory.v1" as const;

export type ConciergeMemoryValue =
  | { kind: "city"; citySlug: string }
  | { kind: "language"; language: (typeof LANGUAGES)[number] }
  | { kind: "date_window"; from: string; to: string }
  | { kind: "locale"; locale: "ru" | "en" | "ar" };

export type ConciergeMemoryItem = {
  id: string;
  value: ConciergeMemoryValue;
  createdAt: string;
  expiresAt: string;
};

export type ConciergeMemoryConsent = {
  enabled: boolean;
  version: typeof MEMORY_CONSENT_VERSION;
  retentionDays: MemoryRetentionDays;
  optedInAt: string | null;
  expiresAt: string | null;
  withdrawnAt: string | null;
};

export type ConciergeMemorySnapshot = {
  available: boolean;
  consent: ConciergeMemoryConsent | null;
  items: ConciergeMemoryItem[];
};

export type ConciergeMemoryFailure =
  "AUTH_REQUIRED" | "UNAVAILABLE" | "CONSENT_REQUIRED" | "INVALID_ITEM" | "NOT_FOUND";

export type ConciergeMemoryMutation =
  { ok: true; snapshot: ConciergeMemorySnapshot } | { ok: false; reason: ConciergeMemoryFailure };

type SafeAuditMetadata = {
  kind?: ConciergeMemoryKind;
  retentionDays?: MemoryRetentionDays;
  deletedCount?: number;
  source?: "user" | "concierge";
};

type MemoryRow = {
  id: string;
  kind: string;
  value: unknown;
  created_at: Date | string;
  expires_at: Date | string;
};

type ConsentRow = {
  version: string;
  retention_days: number;
  opted_in_at: Date | string;
  expires_at: Date | string;
  withdrawn_at: Date | string | null;
};

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const SLUG_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const ISO_DATE_TIME_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z$/;
const LANGUAGE_SET = new Set<string>(LANGUAGES);
const CITY_SET = new Set(CITIES.map((city) => city.slug));

let schemaPromise: Promise<void> | null = null;

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

function validDateOnly(value: string): boolean {
  if (!DATE_RE.test(value)) return false;
  const parsed = new Date(`${value}T12:00:00.000Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

function validRetentionDays(value: number): value is MemoryRetentionDays {
  return (MEMORY_RETENTION_DAYS as readonly number[]).includes(value);
}

/** Return only one of the four allow-listed, non-secret memory shapes. */
export function normalizeMemoryValue(
  kind: ConciergeMemoryKind,
  value: unknown,
): ConciergeMemoryValue | null {
  if (!isRecord(value)) return null;
  const keys = Object.keys(value);
  if (kind === "city") {
    if (keys.length !== 2 || keys.some((key) => !["kind", "citySlug"].includes(key))) return null;
    const citySlug = value.citySlug;
    if (value.kind !== kind || typeof citySlug !== "string" || !SLUG_RE.test(citySlug)) return null;
    if (!CITY_SET.has(citySlug)) return null;
    return { kind, citySlug };
  }
  if (kind === "language") {
    if (keys.length !== 2 || keys.some((key) => !["kind", "language"].includes(key))) return null;
    const language = value.language;
    if (value.kind !== kind || typeof language !== "string" || !LANGUAGE_SET.has(language))
      return null;
    return { kind, language: language as (typeof LANGUAGES)[number] };
  }
  if (kind === "locale") {
    if (keys.length !== 2 || keys.some((key) => !["kind", "locale"].includes(key))) return null;
    const locale = value.locale;
    if (value.kind !== kind || (locale !== "ru" && locale !== "en" && locale !== "ar")) return null;
    return { kind, locale };
  }
  if (keys.length !== 3 || keys.some((key) => !["kind", "from", "to"].includes(key))) return null;
  const from = value.from;
  const to = value.to;
  if (value.kind !== kind || typeof from !== "string" || typeof to !== "string") return null;
  if (!validDateOnly(from) || !validDateOnly(to) || from > to) return null;
  const span =
    (Date.parse(`${to}T12:00:00.000Z`) - Date.parse(`${from}T12:00:00.000Z`)) / 86_400_000;
  return span <= 31 ? { kind, from, to } : null;
}

export function memoryExpiry(now: Date, retentionDays: MemoryRetentionDays): string {
  return new Date(now.getTime() + retentionDays * 86_400_000).toISOString();
}

function iso(value: Date | string | null): string | null {
  if (value === null) return null;
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

function validUserId(userId: number): boolean {
  return Number.isSafeInteger(userId) && userId > 0;
}

function unavailableSnapshot(): ConciergeMemorySnapshot {
  return { available: false, consent: null, items: [] };
}

function unavailableMutation(): { ok: false; reason: "UNAVAILABLE" } {
  return { ok: false, reason: "UNAVAILABLE" };
}

export function ensureConciergeMemorySchema(): Promise<void> {
  if (!dbAvailable()) return Promise.resolve();
  if (!schemaPromise) {
    const s = sql();
    schemaPromise = (async () => {
      await ensureSchema();
      await s`
        CREATE TABLE IF NOT EXISTS concierge_memory_consents (
          tg_user_id BIGINT PRIMARY KEY,
          consent_version TEXT NOT NULL,
          retention_days INT NOT NULL CHECK (retention_days IN (7, 30, 90)),
          opted_in_at TIMESTAMPTZ NOT NULL,
          expires_at TIMESTAMPTZ NOT NULL,
          withdrawn_at TIMESTAMPTZ
        )
      `;
      await s`
        CREATE TABLE IF NOT EXISTS concierge_memory_items (
          id UUID PRIMARY KEY,
          tg_user_id BIGINT NOT NULL,
          kind TEXT NOT NULL CHECK (kind IN ('city', 'language', 'date_window', 'locale')),
          value JSONB NOT NULL,
          created_at TIMESTAMPTZ NOT NULL,
          expires_at TIMESTAMPTZ NOT NULL
        )
      `;
      await s`CREATE INDEX IF NOT EXISTS idx_concierge_memory_items_owner_expiry ON concierge_memory_items(tg_user_id, expires_at)`;
      await s`
        CREATE TABLE IF NOT EXISTS concierge_memory_audit (
          id UUID PRIMARY KEY,
          tg_user_id BIGINT NOT NULL,
          actor_tg_user_id BIGINT NOT NULL,
          action TEXT NOT NULL CHECK (action IN ('consent_granted', 'consent_withdrawn', 'item_created', 'item_deleted', 'item_expired')),
          item_id UUID,
          metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
          created_at TIMESTAMPTZ NOT NULL
        )
      `;
      await s`CREATE INDEX IF NOT EXISTS idx_concierge_memory_audit_owner ON concierge_memory_audit(tg_user_id, created_at DESC)`;
    })().catch((error) => {
      schemaPromise = null;
      throw error;
    });
  }
  return schemaPromise;
}

function rowToItem(row: MemoryRow): ConciergeMemoryItem | null {
  if (
    row.kind !== "city" &&
    row.kind !== "language" &&
    row.kind !== "date_window" &&
    row.kind !== "locale"
  )
    return null;
  const value = normalizeMemoryValue(row.kind, row.value);
  const createdAt = iso(row.created_at);
  const expiresAt = iso(row.expires_at);
  if (!value || !createdAt || !expiresAt) return null;
  return { id: row.id, value, createdAt, expiresAt };
}

function rowToConsent(row: ConsentRow, now: Date): ConciergeMemoryConsent | null {
  if (row.version !== MEMORY_CONSENT_VERSION || !validRetentionDays(row.retention_days))
    return null;
  const optedInAt = iso(row.opted_in_at);
  const expiresAt = iso(row.expires_at);
  const withdrawnAt = iso(row.withdrawn_at);
  if (!optedInAt || !expiresAt) return null;
  return {
    enabled: !withdrawnAt && new Date(expiresAt).getTime() > now.getTime(),
    version: MEMORY_CONSENT_VERSION,
    retentionDays: row.retention_days,
    optedInAt,
    expiresAt,
    withdrawnAt,
  };
}

async function audit(
  tx: postgres.TransactionSql,
  ownerId: number,
  action:
    "consent_granted" | "consent_withdrawn" | "item_created" | "item_deleted" | "item_expired",
  itemId: string | null,
  metadata: SafeAuditMetadata,
  now: Date,
): Promise<void> {
  await tx`
    INSERT INTO concierge_memory_audit ${sql()({
      id: globalThis.crypto.randomUUID(),
      tg_user_id: ownerId,
      actor_tg_user_id: ownerId,
      action,
      item_id: itemId,
      metadata: JSON.stringify(metadata),
      created_at: now,
    })}
  `;
}

export async function purgeExpiredConciergeMemory(
  userId?: number,
  now = new Date(),
): Promise<number> {
  if (!dbAvailable() || (userId !== undefined && !validUserId(userId))) return 0;
  try {
    await ensureConciergeMemorySchema();
    const s = sql();
    return await s.begin(async (tx) => {
      const rows = await tx<Pick<MemoryRow, "id" | "kind">[]>`
        DELETE FROM concierge_memory_items
        WHERE expires_at <= ${now}
          AND (${userId ?? null}::bigint IS NULL OR tg_user_id = ${userId ?? null}::bigint)
        RETURNING id, kind
      `;
      for (const row of rows) {
        if (
          row.kind === "city" ||
          row.kind === "language" ||
          row.kind === "date_window" ||
          row.kind === "locale"
        )
          await audit(tx, userId ?? 0, "item_expired", row.id, { kind: row.kind }, now);
      }
      return rows.length;
    });
  } catch (error) {
    console.error(
      "[concierge-memory] expiry sweep unavailable:",
      error instanceof Error ? error.message : error,
    );
    return 0;
  }
}

export async function getConciergeMemory(
  userId: number,
  now = new Date(),
): Promise<ConciergeMemorySnapshot> {
  if (!validUserId(userId) || !dbAvailable()) return unavailableSnapshot();
  try {
    await purgeExpiredConciergeMemory(userId, now);
    await ensureConciergeMemorySchema();
    const s = sql();
    const [consent] = await s<ConsentRow[]>`
      SELECT consent_version AS version, retention_days, opted_in_at, expires_at, withdrawn_at
      FROM concierge_memory_consents WHERE tg_user_id = ${userId}
    `;
    const rows = await s<MemoryRow[]>`
      SELECT id::text, kind, value, created_at, expires_at
      FROM concierge_memory_items
      WHERE tg_user_id = ${userId} AND expires_at > ${now}
      ORDER BY created_at DESC
    `;
    return {
      available: true,
      consent: consent ? rowToConsent(consent, now) : null,
      items: rows.map(rowToItem).filter((item): item is ConciergeMemoryItem => !!item),
    };
  } catch (error) {
    console.error(
      "[concierge-memory] read unavailable:",
      error instanceof Error ? error.message : error,
    );
    return unavailableSnapshot();
  }
}

export async function optInConciergeMemory(
  userId: number,
  retentionDays: MemoryRetentionDays,
  now = new Date(),
): Promise<ConciergeMemoryMutation> {
  if (!validUserId(userId) || !validRetentionDays(retentionDays)) return unavailableMutation();
  if (!dbAvailable()) return unavailableMutation();
  try {
    await ensureConciergeMemorySchema();
    const expiresAt = memoryExpiry(now, retentionDays);
    const s = sql();
    await s.begin(async (tx) => {
      await tx`SELECT pg_advisory_xact_lock(${userId}::bigint)`;
      await tx`
        INSERT INTO concierge_memory_consents ${sql()({
          tg_user_id: userId,
          consent_version: MEMORY_CONSENT_VERSION,
          retention_days: retentionDays,
          opted_in_at: now,
          expires_at: expiresAt,
          withdrawn_at: null,
        })}
        ON CONFLICT (tg_user_id) DO UPDATE SET
          consent_version = EXCLUDED.consent_version,
          retention_days = EXCLUDED.retention_days,
          opted_in_at = EXCLUDED.opted_in_at,
          expires_at = EXCLUDED.expires_at,
          withdrawn_at = NULL
      `;
      await audit(tx, userId, "consent_granted", null, { retentionDays, source: "user" }, now);
    });
    return { ok: true, snapshot: await getConciergeMemory(userId, now) };
  } catch (error) {
    console.error(
      "[concierge-memory] opt-in unavailable:",
      error instanceof Error ? error.message : error,
    );
    return unavailableMutation();
  }
}

export async function withdrawConciergeMemory(
  userId: number,
  now = new Date(),
): Promise<ConciergeMemoryMutation> {
  if (!validUserId(userId) || !dbAvailable()) return unavailableMutation();
  try {
    await ensureConciergeMemorySchema();
    const s = sql();
    await s.begin(async (tx) => {
      await tx`SELECT pg_advisory_xact_lock(${userId}::bigint)`;
      const deleted = await tx`
        DELETE FROM concierge_memory_items WHERE tg_user_id = ${userId}
      `;
      await tx`
        UPDATE concierge_memory_consents
        SET withdrawn_at = ${now}, expires_at = ${now}
        WHERE tg_user_id = ${userId}
      `;
      await audit(
        tx,
        userId,
        "consent_withdrawn",
        null,
        { deletedCount: deleted.count, source: "user" },
        now,
      );
    });
    return { ok: true, snapshot: await getConciergeMemory(userId, now) };
  } catch (error) {
    console.error(
      "[concierge-memory] withdrawal unavailable:",
      error instanceof Error ? error.message : error,
    );
    return unavailableMutation();
  }
}

export async function addConciergeMemoryItem(
  userId: number,
  kind: ConciergeMemoryKind,
  rawValue: unknown,
  now = new Date(),
): Promise<ConciergeMemoryMutation> {
  const value = normalizeMemoryValue(kind, rawValue);
  if (!validUserId(userId) || !value) return { ok: false, reason: "INVALID_ITEM" };
  if (!dbAvailable()) return unavailableMutation();
  try {
    await ensureConciergeMemorySchema();
    const s = sql();
    await s.begin(async (tx) => {
      await tx`SELECT pg_advisory_xact_lock(${userId}::bigint)`;
      const [consent] = await tx<
        { expires_at: Date | string; withdrawn_at: Date | string | null }[]
      >`
        SELECT expires_at, withdrawn_at FROM concierge_memory_consents WHERE tg_user_id = ${userId}
      `;
      if (
        !consent ||
        consent.withdrawn_at ||
        new Date(consent.expires_at).getTime() <= now.getTime()
      )
        throw new Error("CONSENT_REQUIRED");
      const id = globalThis.crypto.randomUUID();
      await tx`
        INSERT INTO concierge_memory_items ${sql()({
          id,
          tg_user_id: userId,
          kind,
          value: JSON.stringify(value),
          created_at: now,
          expires_at: new Date(
            Math.min(new Date(consent.expires_at).getTime(), now.getTime() + 90 * 86_400_000),
          ),
        })}
      `;
      await audit(tx, userId, "item_created", id, { kind, source: "concierge" }, now);
    });
    return { ok: true, snapshot: await getConciergeMemory(userId, now) };
  } catch (error) {
    if (error instanceof Error && error.message === "CONSENT_REQUIRED")
      return { ok: false, reason: "CONSENT_REQUIRED" };
    console.error(
      "[concierge-memory] item write unavailable:",
      error instanceof Error ? error.message : error,
    );
    return unavailableMutation();
  }
}

export async function deleteConciergeMemoryItem(
  userId: number,
  itemId: string,
  now = new Date(),
): Promise<ConciergeMemoryMutation> {
  if (!validUserId(userId) || !/^[0-9a-f-]{36}$/i.test(itemId))
    return { ok: false, reason: "NOT_FOUND" };
  if (!dbAvailable()) return unavailableMutation();
  try {
    await ensureConciergeMemorySchema();
    const s = sql();
    await s.begin(async (tx) => {
      await tx`SELECT pg_advisory_xact_lock(${userId}::bigint)`;
      const [item] = await tx<{ kind: string }[]>`
        SELECT kind FROM concierge_memory_items WHERE id = ${itemId}::uuid AND tg_user_id = ${userId}
      `;
      if (!item) throw new Error("NOT_FOUND");
      await tx`DELETE FROM concierge_memory_items WHERE id = ${itemId}::uuid AND tg_user_id = ${userId}`;
      if (
        item.kind === "city" ||
        item.kind === "language" ||
        item.kind === "date_window" ||
        item.kind === "locale"
      )
        await audit(tx, userId, "item_deleted", itemId, { kind: item.kind }, now);
    });
    return { ok: true, snapshot: await getConciergeMemory(userId, now) };
  } catch (error) {
    if (error instanceof Error && error.message === "NOT_FOUND")
      return { ok: false, reason: "NOT_FOUND" };
    console.error(
      "[concierge-memory] item delete unavailable:",
      error instanceof Error ? error.message : error,
    );
    return unavailableMutation();
  }
}

function currentUser(initData: string): TgUser | null {
  return (initData ? verifyInitData(initData) : null) ?? readSession(getCookie(SESSION_COOKIE));
}

const auth = z.object({ initData: z.string().max(16_384).default("") });
const retentionInput = auth.extend({ retentionDays: z.number().int() });
const itemInput = auth.extend({ kind: z.enum([...MEMORY_KINDS]), value: z.unknown() });
const deleteInput = auth.extend({ itemId: z.string().uuid() });

function authRequired(): { ok: false; reason: "AUTH_REQUIRED" } {
  return { ok: false, reason: "AUTH_REQUIRED" };
}

export const conciergeMemoryGet = createServerFn({ method: "POST" })
  .validator((value: unknown) => auth.parse(value))
  .handler(async ({ data }) => {
    const user = currentUser(data.initData);
    return user
      ? { ok: true as const, snapshot: await getConciergeMemory(user.id) }
      : authRequired();
  });

export const conciergeMemoryOptIn = createServerFn({ method: "POST" })
  .validator((value: unknown) => retentionInput.parse(value))
  .handler(async ({ data }) => {
    const user = currentUser(data.initData);
    if (!user) return authRequired();
    if (!validRetentionDays(data.retentionDays))
      return { ok: false as const, reason: "INVALID_ITEM" as const };
    return optInConciergeMemory(user.id, data.retentionDays);
  });

export const conciergeMemoryWithdraw = createServerFn({ method: "POST" })
  .validator((value: unknown) => auth.parse(value))
  .handler(async ({ data }) => {
    const user = currentUser(data.initData);
    return user ? withdrawConciergeMemory(user.id) : authRequired();
  });

export const conciergeMemoryAdd = createServerFn({ method: "POST" })
  .validator((value: unknown) => itemInput.parse(value))
  .handler(async ({ data }) => {
    const user = currentUser(data.initData);
    if (!user) return authRequired();
    return addConciergeMemoryItem(user.id, data.kind, data.value);
  });

export const conciergeMemoryDelete = createServerFn({ method: "POST" })
  .validator((value: unknown) => deleteInput.parse(value))
  .handler(async ({ data }) => {
    const user = currentUser(data.initData);
    return user ? deleteConciergeMemoryItem(user.id, data.itemId) : authRequired();
  });

export const __conciergeMemoryInternals = {
  validRetentionDays,
  validDateOnly,
  unavailableSnapshot,
  iso,
  ISO_DATE_TIME_RE,
};
