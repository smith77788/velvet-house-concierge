import { dbAvailable, ensureSchema, sql } from "./db";
import { getCity } from "@/lib/cities";
import { randomUUID } from "node:crypto";

/** Canonical scope for access to every configured city. */
export const ALL_CITY_SCOPE = "all" as const;
export const DEFAULT_GRACE_DAYS = 3;
const MAX_DAYS = 3_650;
const MAX_GRACE_DAYS = 30;

export type EntitlementScope = typeof ALL_CITY_SCOPE | string;
export type EntitlementStatus = "active" | "revoked" | "refunded";
export type EntitlementState = "active" | "grace" | "expired" | EntitlementStatus;

export type ScopeNormalization =
  | { ok: true; scope: EntitlementScope; kind: "all" | "city" }
  | { ok: false; reason: "invalid_scope" };

export type ProfileCitiesInput = {
  citySlug?: unknown;
  city_slug?: unknown;
  citySlugs?: unknown;
  city_slugs?: unknown;
  locations?: unknown;
};

export type ProfileCityNormalization = {
  cities: string[];
  invalid: string[];
};

export type EntitlementRecord = {
  id: string;
  userId: number;
  scope: EntitlementScope;
  expiresAt: string;
  graceUntil: string;
  status: EntitlementStatus;
  version: number;
  source: string | null;
  paymentReference: string | null;
};

export type EntitlementCheck = {
  allowed: boolean;
  state: EntitlementState | "none" | "invalid";
  reason:
    | "active"
    | "grace"
    | "expired"
    | "revoked"
    | "refunded"
    | "not_found"
    | "invalid_scope"
    | "invalid_profile"
    | "invalid_grant";
  requestedScope: EntitlementScope | null;
  matchedScope: EntitlementScope | null;
  expiresAt: string | null;
  graceUntil: string | null;
  evaluatedAt: string;
  failClosed: boolean;
  audit: {
    decision: "allow" | "deny";
    reason: EntitlementCheck["reason"];
    requestedScope: EntitlementScope | null;
    matchedScope: EntitlementScope | null;
    evaluatedAt: string;
    failClosed: boolean;
  };
};

export type EntitlementAction = "grant" | "revoke" | "refund";

export type EntitlementCommand = {
  action: EntitlementAction;
  userId: number;
  scope: unknown;
  idempotencyKey: string;
  days?: number;
  graceDays?: number;
  source?: string | null;
  paymentReference?: string | null;
};

export type EntitlementAudit = {
  eventId: string;
  idempotencyKey: string;
  action: EntitlementAction;
  userId: number;
  scope: EntitlementScope | null;
  replayed: boolean;
  previousExpiresAt: string | null;
  resultingExpiresAt: string | null;
  createdAt: string;
};

export type EntitlementMutationResult = {
  ok: boolean;
  action: EntitlementAction;
  reason:
    | "granted"
    | "revoked"
    | "refunded"
    | "replayed"
    | "not_found"
    | "invalid_input"
    | "unavailable"
    | "failed";
  entitlement: EntitlementRecord | null;
  audit: EntitlementAudit;
};

export type EntitlementStateStore = {
  record: EntitlementRecord | null;
  ledger: readonly { idempotencyKey: string; result: EntitlementMutationResult }[];
};

type NormalizedCommand = Omit<EntitlementCommand, "scope" | "idempotencyKey"> & {
  scope: EntitlementScope;
  idempotencyKey: string;
  days: number;
  graceDays: number;
};

function validUserId(userId: unknown): userId is number {
  return typeof userId === "number" && Number.isSafeInteger(userId) && userId > 0;
}

function validDate(value: unknown): Date | null {
  if (value instanceof Date && Number.isFinite(value.getTime())) return new Date(value);
  if (typeof value !== "string" && typeof value !== "number") return null;
  const date = new Date(value);
  return Number.isFinite(date.getTime()) ? date : null;
}

function iso(value: Date): string {
  return value.toISOString();
}

function daysToMs(days: number): number {
  return days * 86_400_000;
}

function boundedDays(value: unknown, fallback: number, max: number): number | null {
  const days = value === undefined ? fallback : value;
  return typeof days === "number" && Number.isSafeInteger(days) && days >= 0 && days <= max
    ? days
    : null;
}

/**
 * Normalize all supported input to `all` or a configured city slug.
 * Unknown, empty and ambiguous scopes never become a permissive scope.
 */
export function normalizeScope(input: unknown): ScopeNormalization {
  if (typeof input !== "string") return { ok: false, reason: "invalid_scope" };
  const value = input.trim().toLowerCase();
  if (["all", "all-city", "all-cities", "all_cities"].includes(value)) {
    return { ok: true, scope: ALL_CITY_SCOPE, kind: "all" };
  }
  if (!value || value === "*" || value.includes("/")) {
    return { ok: false, reason: "invalid_scope" };
  }
  return getCity(value)
    ? { ok: true, scope: value, kind: "city" }
    : { ok: false, reason: "invalid_scope" };
}

function addUniqueCity(out: Set<string>, invalid: Set<string>, value: unknown): void {
  if (typeof value !== "string" || !value.trim()) return;
  const normalized = normalizeScope(value);
  if (normalized.ok && normalized.kind === "city") out.add(normalized.scope);
  else invalid.add(value.trim().toLowerCase());
}

/** Normalize a profile's primary and secondary locations without losing multi-city inheritance. */
export function normalizeProfileCities(profile: ProfileCitiesInput): ProfileCityNormalization {
  const cities = new Set<string>();
  const invalid = new Set<string>();
  addUniqueCity(cities, invalid, profile.citySlug);
  addUniqueCity(cities, invalid, profile.city_slug);
  for (const key of ["citySlugs", "city_slugs"] as const) {
    const values = profile[key];
    if (Array.isArray(values)) for (const value of values) addUniqueCity(cities, invalid, value);
    else if (values !== undefined && values !== null)
      invalid.add(String(values).trim().toLowerCase());
  }
  if (Array.isArray(profile.locations)) {
    for (const location of profile.locations) {
      if (typeof location === "string") addUniqueCity(cities, invalid, location);
      else if (location && typeof location === "object") {
        const item = location as { citySlug?: unknown; city_slug?: unknown };
        addUniqueCity(cities, invalid, item.citySlug);
        addUniqueCity(cities, invalid, item.city_slug);
      } else if (location !== null && location !== undefined) {
        invalid.add(String(location).trim().toLowerCase());
      }
    }
  } else if (profile.locations !== undefined && profile.locations !== null) {
    invalid.add(String(profile.locations).trim().toLowerCase());
  }
  return { cities: [...cities], invalid: [...invalid] };
}

export function profileCitySlugs(profile: ProfileCitiesInput): string[] {
  return normalizeProfileCities(profile).cities;
}

export function scopeCoversCities(scope: unknown, cities: readonly string[]): boolean {
  const normalized = normalizeScope(scope);
  if (!normalized.ok || !cities.length) return false;
  const normalizedCities = cities.map((city) => normalizeScope(city));
  const cityScopes = normalizedCities.filter(
    (city): city is { ok: true; scope: EntitlementScope; kind: "city" } =>
      city.ok && city.kind === "city",
  );
  if (cityScopes.length !== cities.length) return false;
  const requestedCityScope: string | null = normalized.kind === "city" ? normalized.scope : null;
  if (requestedCityScope === null) return true;
  return cityScopes.some((city) => city.scope === requestedCityScope);
}

function checkResult(input: Omit<EntitlementCheck, "audit">): EntitlementCheck {
  return {
    ...input,
    audit: {
      decision: input.allowed ? "allow" : "deny",
      reason: input.reason,
      requestedScope: input.requestedScope,
      matchedScope: input.matchedScope,
      evaluatedAt: input.evaluatedAt,
      failClosed: input.failClosed,
    },
  };
}

function deniedCheck(
  reason: EntitlementCheck["reason"],
  requestedScope: EntitlementScope | null,
  now: Date,
): EntitlementCheck {
  return checkResult({
    allowed: false,
    state: reason === "invalid_scope" || reason === "invalid_profile" ? "invalid" : "none",
    reason,
    requestedScope,
    matchedScope: null,
    expiresAt: null,
    graceUntil: null,
    evaluatedAt: iso(now),
    failClosed: true,
  });
}

function evaluateRecord(record: EntitlementRecord, now: Date): EntitlementCheck | null {
  const normalized = normalizeScope(record.scope);
  const expires = validDate(record.expiresAt);
  const grace = validDate(record.graceUntil);
  if (!normalized.ok || !expires || !grace) return null;
  if (record.status === "revoked") {
    return checkResult({
      allowed: false,
      state: "revoked",
      reason: "revoked",
      requestedScope: normalized.scope,
      matchedScope: normalized.scope,
      expiresAt: iso(expires),
      graceUntil: iso(grace),
      evaluatedAt: iso(now),
      failClosed: true,
    });
  }
  if (record.status === "refunded") {
    return checkResult({
      allowed: false,
      state: "refunded",
      reason: "refunded",
      requestedScope: normalized.scope,
      matchedScope: normalized.scope,
      expiresAt: iso(expires),
      graceUntil: iso(grace),
      evaluatedAt: iso(now),
      failClosed: true,
    });
  }
  if (now < expires) {
    return checkResult({
      allowed: true,
      state: "active",
      reason: "active",
      requestedScope: normalized.scope,
      matchedScope: normalized.scope,
      expiresAt: iso(expires),
      graceUntil: iso(grace),
      evaluatedAt: iso(now),
      failClosed: false,
    });
  }
  if (now <= grace) {
    return checkResult({
      allowed: true,
      state: "grace",
      reason: "grace",
      requestedScope: normalized.scope,
      matchedScope: normalized.scope,
      expiresAt: iso(expires),
      graceUntil: iso(grace),
      evaluatedAt: iso(now),
      failClosed: false,
    });
  }
  return checkResult({
    allowed: false,
    state: "expired",
    reason: "expired",
    requestedScope: normalized.scope,
    matchedScope: normalized.scope,
    expiresAt: iso(expires),
    graceUntil: iso(grace),
    evaluatedAt: iso(now),
    failClosed: true,
  });
}

/** Fail-closed policy check for one city or all-city access. */
export function checkEntitlement(
  grants: readonly EntitlementRecord[],
  requestedScopeInput: unknown,
  nowInput: Date | string | number = new Date(),
): EntitlementCheck {
  const now = validDate(nowInput);
  if (!now) return deniedCheck("invalid_scope", null, new Date(0));
  const requested = normalizeScope(requestedScopeInput);
  if (!requested.ok) return deniedCheck("invalid_scope", null, now);

  const candidates = grants
    .map((grant) => {
      const normalized = normalizeScope(grant.scope);
      return normalized.ok &&
        (normalized.kind === "all" || normalized.scope === requested.scope) &&
        (requested.kind === "city" || normalized.kind === "all")
        ? { grant: { ...grant, scope: normalized.scope }, normalized }
        : null;
    })
    .filter((value): value is NonNullable<typeof value> => value !== null);
  const ranked = candidates.sort(
    (a, b) => (a.normalized.kind === "all" ? -1 : 1) - (b.normalized.kind === "all" ? -1 : 1),
  );
  for (const candidate of ranked) {
    const result = evaluateRecord(candidate.grant, now);
    if (result && (result.allowed || result.reason === "revoked" || result.reason === "refunded")) {
      return {
        ...result,
        requestedScope: requested.scope,
        matchedScope: candidate.normalized.scope,
      };
    }
  }
  const expired = ranked.map((candidate) => evaluateRecord(candidate.grant, now)).find(Boolean);
  if (expired) return { ...expired, requestedScope: requested.scope };
  return deniedCheck("not_found", requested.scope, now);
}

/** Check a profile against every assigned city; one matching city is enough. */
export function checkProfileEntitlement(
  grants: readonly EntitlementRecord[],
  profile: ProfileCitiesInput,
  nowInput: Date | string | number = new Date(),
): EntitlementCheck {
  const now = validDate(nowInput) ?? new Date(0);
  const normalized = normalizeProfileCities(profile);
  if (!normalized.cities.length || normalized.invalid.length) {
    return deniedCheck("invalid_profile", null, now);
  }
  const checks = normalized.cities.map((city) => checkEntitlement(grants, city, now));
  const allowed = checks.find((check) => check.allowed);
  if (allowed) return allowed;
  return (
    checks.find((check) => check.reason === "revoked" || check.reason === "refunded") ?? checks[0]
  );
}

export function renewExpiry(
  currentExpiry: unknown,
  days: number,
  nowInput: Date | string | number,
): string | null {
  const now = validDate(nowInput);
  if (!now || !Number.isSafeInteger(days) || days <= 0 || days > MAX_DAYS) return null;
  const current = validDate(currentExpiry);
  const base = current && current > now ? current : now;
  return iso(new Date(base.getTime() + daysToMs(days)));
}

export function graceExpiry(expiresAt: unknown, graceDays = DEFAULT_GRACE_DAYS): string | null {
  const expiry = validDate(expiresAt);
  if (!expiry || !Number.isSafeInteger(graceDays) || graceDays < 0 || graceDays > MAX_GRACE_DAYS)
    return null;
  return iso(new Date(expiry.getTime() + daysToMs(graceDays)));
}

function normalizeCommand(
  command: EntitlementCommand,
):
  | { ok: true; command: NormalizedCommand }
  | { ok: false; action: EntitlementAction; userId: number; key: string } {
  const action = command.action;
  const key = typeof command.idempotencyKey === "string" ? command.idempotencyKey.trim() : "";
  const scope = normalizeScope(command.scope);
  const days = boundedDays(command.days, 0, MAX_DAYS);
  const graceDays = boundedDays(command.graceDays, DEFAULT_GRACE_DAYS, MAX_GRACE_DAYS);
  const valid =
    (action === "grant"
      ? days !== null && days > 0
      : action === "refund"
        ? days !== null && days > 0
        : true) &&
    graceDays !== null &&
    validUserId(command.userId) &&
    scope.ok &&
    key.length > 0 &&
    key.length <= 200;
  if (!valid) return { ok: false, action, userId: command.userId, key };
  return {
    ok: true,
    command: {
      ...command,
      scope: scope.scope,
      idempotencyKey: key,
      days: days as number,
      graceDays: graceDays as number,
    },
  };
}

function mutationAudit(
  command: NormalizedCommand | EntitlementCommand,
  eventId: string,
  now: Date,
  replayed = false,
  previous: string | null = null,
  resulting: string | null = null,
): EntitlementAudit {
  const scope = normalizeScope(command.scope);
  return {
    eventId,
    idempotencyKey: typeof command.idempotencyKey === "string" ? command.idempotencyKey.trim() : "",
    action: command.action,
    userId: command.userId,
    scope: scope.ok ? scope.scope : null,
    replayed,
    previousExpiresAt: previous,
    resultingExpiresAt: resulting,
    createdAt: iso(now),
  };
}

function invalidMutation(
  command: EntitlementCommand,
  now: Date,
  eventId = "invalid",
): EntitlementMutationResult {
  return {
    ok: false,
    action: command.action,
    reason: "invalid_input",
    entitlement: null,
    audit: mutationAudit(command, eventId, now),
  };
}

/**
 * Pure, idempotent state transition used by the DB adapter and unit tests.
 * A ledger key is consumed even for a safe no-op refund/revoke, making retries
 * auditable and preventing a later duplicate callback from changing state.
 */
export function applyEntitlementCommand(
  state: EntitlementStateStore,
  command: EntitlementCommand,
  nowInput: Date | string | number = new Date(),
  options: { eventId?: string } = {},
): { state: EntitlementStateStore; result: EntitlementMutationResult } {
  const now = validDate(nowInput) ?? new Date(0);
  const normalized = normalizeCommand(command);
  if (!normalized.ok) return { state, result: invalidMutation(command, now, options.eventId) };
  const { command: input } = normalized;
  const existingEvent = state.ledger.find((entry) => entry.idempotencyKey === input.idempotencyKey);
  if (existingEvent) {
    return {
      state,
      result: {
        ...existingEvent.result,
        reason: "replayed",
        audit: { ...existingEvent.result.audit, replayed: true },
      },
    };
  }

  const eventId = options.eventId ?? `entitlement-event:${input.idempotencyKey}`;
  const previous = state.record?.expiresAt ?? null;
  let entitlement = state.record;
  let reason: EntitlementMutationResult["reason"] = "not_found";
  if (input.action === "grant") {
    const expiresAt = renewExpiry(
      entitlement?.status === "active" ? entitlement.expiresAt : null,
      input.days,
      now,
    ) as string;
    entitlement = {
      id: entitlement?.id ?? randomUUID(),
      userId: input.userId,
      scope: input.scope,
      expiresAt,
      graceUntil: graceExpiry(expiresAt, input.graceDays) as string,
      status: "active",
      version: (entitlement?.version ?? 0) + 1,
      source: input.source ?? entitlement?.source ?? null,
      paymentReference: input.paymentReference ?? entitlement?.paymentReference ?? null,
    };
    reason = "granted";
  } else if (entitlement) {
    if (input.action === "revoke") {
      entitlement = {
        ...entitlement,
        status: "revoked",
        expiresAt: iso(now),
        graceUntil: iso(now),
        version: entitlement.version + 1,
      };
      reason = "revoked";
    } else {
      const expires = validDate(entitlement.expiresAt);
      const next = expires
        ? new Date(Math.max(now.getTime(), expires.getTime() - daysToMs(input.days)))
        : now;
      entitlement = {
        ...entitlement,
        status: next <= now ? "refunded" : "active",
        expiresAt: iso(next),
        graceUntil: iso(next),
        version: entitlement.version + 1,
      };
      reason = "refunded";
    }
  }
  const result: EntitlementMutationResult = {
    ok: reason !== "not_found",
    action: input.action,
    reason,
    entitlement,
    audit: mutationAudit(input, eventId, now, false, previous, entitlement?.expiresAt ?? null),
  };
  return {
    state: {
      record: entitlement,
      ledger: [...state.ledger, { idempotencyKey: input.idempotencyKey, result }],
    },
    result,
  };
}

type EntitlementDbRow = {
  id: string;
  user_id: number | string;
  scope: string;
  expires_at: Date | string;
  grace_until: Date | string;
  status: EntitlementStatus;
  version: number;
  source: string | null;
  payment_reference: string | null;
};

function mapRow(row: EntitlementDbRow): EntitlementRecord | null {
  const scope = normalizeScope(row.scope);
  const expires = validDate(row.expires_at);
  const grace = validDate(row.grace_until);
  const userId = Number(row.user_id);
  if (!scope.ok || !expires || !grace || !validUserId(userId)) return null;
  return {
    id: row.id,
    userId,
    scope: scope.scope,
    expiresAt: iso(expires),
    graceUntil: iso(grace),
    status: row.status,
    version: Number(row.version),
    source: row.source,
    paymentReference: row.payment_reference,
  };
}

let schemaReady: Promise<void> | null = null;

/** Create only this layer's tables; no legacy schema or payment tables are altered. */
export function ensureEntitlementsSchema(): Promise<void> {
  if (!dbAvailable()) return Promise.reject(new Error("entitlements database unavailable"));
  schemaReady ??= (async () => {
    await ensureSchema();
    const s = sql();
    await s`
      CREATE TABLE IF NOT EXISTS paid_entitlements (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        user_id BIGINT NOT NULL,
        scope TEXT NOT NULL,
        expires_at TIMESTAMPTZ NOT NULL,
        grace_until TIMESTAMPTZ NOT NULL,
        status TEXT NOT NULL CHECK (status IN ('active', 'revoked', 'refunded')),
        version INT NOT NULL DEFAULT 1,
        source TEXT,
        payment_reference TEXT,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        UNIQUE (user_id, scope)
      )`;
    await s`
      CREATE TABLE IF NOT EXISTS paid_entitlement_events (
        id UUID PRIMARY KEY,
        idempotency_key TEXT NOT NULL UNIQUE,
        user_id BIGINT NOT NULL,
        scope TEXT,
        action TEXT NOT NULL CHECK (action IN ('grant', 'revoke', 'refund')),
        result JSONB NOT NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now()
      )`;
    await s`CREATE INDEX IF NOT EXISTS idx_paid_entitlements_user ON paid_entitlements(user_id, scope)`;
    await s`CREATE INDEX IF NOT EXISTS idx_paid_entitlement_events_user ON paid_entitlement_events(user_id, created_at DESC)`;
  })().catch((error) => {
    schemaReady = null;
    throw error;
  });
  return schemaReady;
}

export async function listEntitlements(userId: number): Promise<EntitlementRecord[]> {
  if (!validUserId(userId) || !dbAvailable()) return [];
  try {
    await ensureEntitlementsSchema();
    const rows = await sql()<EntitlementDbRow[]>`
      SELECT id, user_id, scope, expires_at, grace_until, status, version, source, payment_reference
      FROM paid_entitlements WHERE user_id = ${userId} ORDER BY expires_at DESC`;
    return rows.map(mapRow).filter((row): row is EntitlementRecord => row !== null);
  } catch (error) {
    console.error("[entitlements] read failed; denying access", (error as Error).message);
    return [];
  }
}

export async function checkEntitlementFromDb(
  userId: number,
  requestedScope: unknown,
  now: Date | string | number = new Date(),
): Promise<EntitlementCheck> {
  const grants = await listEntitlements(userId);
  return checkEntitlement(grants, requestedScope, now);
}

async function mutateEntitlement(command: EntitlementCommand): Promise<EntitlementMutationResult> {
  const normalized = normalizeCommand(command);
  const now = new Date();
  if (!normalized.ok) return invalidMutation(command, now);
  if (!dbAvailable()) {
    return {
      ok: false,
      action: command.action,
      reason: "unavailable",
      entitlement: null,
      audit: mutationAudit(command, `unavailable:${normalized.command.idempotencyKey}`, now),
    };
  }
  try {
    await ensureEntitlementsSchema();
    return await sql().begin(async (tx) => {
      const input = normalized.command;
      await tx`SELECT pg_advisory_xact_lock(hashtextextended(${`entitlement:${input.userId}:${input.scope}`}, 0))`;
      const [event] = await tx<{ result: EntitlementMutationResult }[]>`
        SELECT result FROM paid_entitlement_events
        WHERE idempotency_key = ${input.idempotencyKey} FOR UPDATE`;
      if (event?.result) {
        return {
          ...event.result,
          reason: "replayed",
          audit: { ...event.result.audit, replayed: true },
        };
      }
      const [row] = await tx<EntitlementDbRow[]>`
        SELECT id, user_id, scope, expires_at, grace_until, status, version, source, payment_reference
        FROM paid_entitlements WHERE user_id = ${input.userId} AND scope = ${input.scope} FOR UPDATE`;
      const current = row ? mapRow(row) : null;
      const transitioned = applyEntitlementCommand({ record: current, ledger: [] }, input, now, {
        eventId: randomUUID(),
      });
      const result = transitioned.result;
      if (result.entitlement) {
        const record = result.entitlement;
        await tx`
          INSERT INTO paid_entitlements
            (id, user_id, scope, expires_at, grace_until, status, version, source, payment_reference)
          VALUES
            (${record.id}::uuid, ${record.userId}, ${record.scope}, ${record.expiresAt}, ${record.graceUntil},
             ${record.status}, ${record.version}, ${record.source}, ${record.paymentReference})
          ON CONFLICT (user_id, scope) DO UPDATE SET
            expires_at = EXCLUDED.expires_at,
            grace_until = EXCLUDED.grace_until,
            status = EXCLUDED.status,
            version = EXCLUDED.version,
            source = EXCLUDED.source,
            payment_reference = EXCLUDED.payment_reference,
            updated_at = now()`;
      }
      await tx`
        INSERT INTO paid_entitlement_events (id, idempotency_key, user_id, scope, action, result)
        VALUES (${result.audit.eventId}::uuid, ${input.idempotencyKey}, ${input.userId}, ${input.scope}, ${input.action}, ${sql().json(result as never)}::jsonb)`;
      return result;
    });
  } catch (error) {
    console.error("[entitlements] mutation failed", (error as Error).message);
    return {
      ok: false,
      action: command.action,
      reason: "failed",
      entitlement: null,
      audit: mutationAudit(command, `failed:${normalized.command.idempotencyKey}`, now),
    };
  }
}

export function grantEntitlement(
  command: Omit<EntitlementCommand, "action">,
): Promise<EntitlementMutationResult> {
  return mutateEntitlement({ ...command, action: "grant" });
}

export function revokeEntitlement(
  command: Omit<EntitlementCommand, "action" | "days">,
): Promise<EntitlementMutationResult> {
  return mutateEntitlement({ ...command, action: "revoke" });
}

export function reconcileRefund(
  command: Omit<EntitlementCommand, "action">,
): Promise<EntitlementMutationResult> {
  return mutateEntitlement({ ...command, action: "refund" });
}
