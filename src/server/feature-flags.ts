import { dbAvailable, ensureSchema, sql } from "./db";

const FLAG_KEY = /^[a-z][a-z0-9]*(?:[._-][a-z0-9]+)*$/;

export type FeatureFlagAudience =
  | { kind: "all" }
  | { kind: "users"; userIds: readonly string[] }
  | { kind: "roles"; roles: readonly string[] }
  | { kind: "percentage"; percent: number };

export type FeatureFlagDefinition = {
  key: string;
  description: string;
  owner: string;
  enabled: boolean;
  killSwitch: boolean;
  audience: FeatureFlagAudience;
  metricName: string;
  expiresAt: string;
  updatedAt: string;
};

export type FeatureFlagContext = {
  subjectId?: string | null;
  roles?: readonly string[];
  now?: Date;
};

export type FeatureFlagEvaluation = {
  key: string;
  enabled: boolean;
  reason:
    "enabled" | "disabled" | "killed" | "expired" | "audience_mismatch" | "invalid_definition";
  metricName: string;
  expiresAt: string | null;
};

export type FeatureFlagAuditEvent = {
  key: string;
  actor: string;
  reason: string;
  action: "register" | "enable" | "disable" | "kill" | "unkill";
  at: string;
};

type FeatureFlagRow = {
  key: string;
  description: string;
  owner: string;
  enabled: boolean;
  kill_switch: boolean;
  audience: unknown;
  metric_name: string;
  expires_at: string | Date;
  updated_at: string | Date;
};

type FeatureFlagAuditRow = {
  key: string;
  actor: string;
  reason: string;
  action: FeatureFlagAuditEvent["action"];
  at: string | Date;
};

function copyAudience(audience: FeatureFlagAudience): FeatureFlagAudience {
  switch (audience.kind) {
    case "all":
      return { kind: "all" };
    case "users":
      return { kind: "users", userIds: [...audience.userIds] };
    case "roles":
      return { kind: "roles", roles: [...audience.roles] };
    case "percentage":
      return { kind: "percentage", percent: audience.percent };
  }
}

function parseAudience(value: unknown): FeatureFlagAudience {
  const parsed = typeof value === "string" ? JSON.parse(value) : value;
  if (!parsed || typeof parsed !== "object" || !("kind" in parsed)) {
    throw new Error("invalid feature flag audience");
  }
  const candidate = parsed as {
    kind?: unknown;
    userIds?: unknown;
    roles?: unknown;
    percent?: unknown;
  };
  if (candidate.kind === "all") return { kind: "all" };
  if (
    candidate.kind === "users" &&
    Array.isArray(candidate.userIds) &&
    candidate.userIds.every((id): id is string => typeof id === "string")
  ) {
    return { kind: "users", userIds: [...candidate.userIds] };
  }
  if (
    candidate.kind === "roles" &&
    Array.isArray(candidate.roles) &&
    candidate.roles.every((role): role is string => typeof role === "string")
  ) {
    return { kind: "roles", roles: [...candidate.roles] };
  }
  if (candidate.kind === "percentage" && typeof candidate.percent === "number") {
    return { kind: "percentage", percent: candidate.percent };
  }
  throw new Error("invalid feature flag audience");
}

function fromRow(row: FeatureFlagRow): FeatureFlagDefinition {
  const definition: FeatureFlagDefinition = {
    key: row.key,
    description: row.description,
    owner: row.owner,
    enabled: row.enabled,
    killSwitch: row.kill_switch,
    audience: parseAudience(row.audience),
    metricName: row.metric_name,
    expiresAt: new Date(row.expires_at).toISOString(),
    updatedAt: new Date(row.updated_at).toISOString(),
  };
  validateFeatureFlag(definition);
  return definition;
}

function fromAuditRow(row: FeatureFlagAuditRow): FeatureFlagAuditEvent {
  return {
    key: row.key,
    actor: row.actor,
    reason: row.reason,
    action: row.action,
    at: new Date(row.at).toISOString(),
  };
}

function stableBucket(value: string): number {
  let hash = 2166136261;
  for (const char of value) {
    hash ^= char.charCodeAt(0);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0) % 100;
}

export function validateFeatureFlag(definition: FeatureFlagDefinition): void {
  if (!FLAG_KEY.test(definition.key)) throw new Error("invalid feature flag key");
  if (!definition.description.trim()) throw new Error("feature flag description is required");
  if (!definition.owner.trim()) throw new Error("feature flag owner is required");
  if (!definition.metricName.trim()) throw new Error("feature flag metric is required");
  if (!Number.isFinite(Date.parse(definition.expiresAt))) {
    throw new Error("feature flag expiry must be an ISO timestamp");
  }
  if (
    definition.audience.kind === "percentage" &&
    (!Number.isInteger(definition.audience.percent) ||
      definition.audience.percent < 0 ||
      definition.audience.percent > 100)
  ) {
    throw new Error("feature flag percentage must be an integer from 0 to 100");
  }
  if (
    definition.audience.kind === "users" &&
    definition.audience.userIds.some((id) => !id.trim())
  ) {
    throw new Error("feature flag user audience contains an empty id");
  }
  if (
    definition.audience.kind === "roles" &&
    definition.audience.roles.some((role) => !role.trim())
  ) {
    throw new Error("feature flag role audience contains an empty role");
  }
}

function audienceMatches(audience: FeatureFlagAudience, context: FeatureFlagContext): boolean {
  switch (audience.kind) {
    case "all":
      return true;
    case "users":
      return context.subjectId != null && audience.userIds.includes(context.subjectId);
    case "roles":
      return (context.roles ?? []).some((role) => audience.roles.includes(role));
    case "percentage":
      return context.subjectId != null && stableBucket(context.subjectId) < audience.percent;
  }
}

export function evaluateFeatureFlag(
  definition: FeatureFlagDefinition,
  context: FeatureFlagContext = {},
): FeatureFlagEvaluation {
  try {
    validateFeatureFlag(definition);
  } catch {
    return {
      key: definition.key,
      enabled: false,
      reason: "invalid_definition",
      metricName: definition.metricName,
      expiresAt: definition.expiresAt || null,
    };
  }
  if (definition.killSwitch) {
    return {
      key: definition.key,
      enabled: false,
      reason: "killed",
      metricName: definition.metricName,
      expiresAt: definition.expiresAt,
    };
  }
  if ((context.now ?? new Date()).getTime() >= Date.parse(definition.expiresAt)) {
    return {
      key: definition.key,
      enabled: false,
      reason: "expired",
      metricName: definition.metricName,
      expiresAt: definition.expiresAt,
    };
  }
  if (!definition.enabled) {
    return {
      key: definition.key,
      enabled: false,
      reason: "disabled",
      metricName: definition.metricName,
      expiresAt: definition.expiresAt,
    };
  }
  if (!audienceMatches(definition.audience, context)) {
    return {
      key: definition.key,
      enabled: false,
      reason: "audience_mismatch",
      metricName: definition.metricName,
      expiresAt: definition.expiresAt,
    };
  }
  return {
    key: definition.key,
    enabled: true,
    reason: "enabled",
    metricName: definition.metricName,
    expiresAt: definition.expiresAt,
  };
}

export class FeatureFlagRegistry {
  private readonly flags = new Map<string, FeatureFlagDefinition>();
  private readonly audit: FeatureFlagAuditEvent[] = [];

  constructor(definitions: readonly FeatureFlagDefinition[] = []) {
    for (const definition of definitions) this.register(definition, "bootstrap", "bootstrap");
  }

  register(definition: FeatureFlagDefinition, actor: string, reason: string): void {
    validateFeatureFlag(definition);
    this.flags.set(definition.key, { ...definition, audience: copyAudience(definition.audience) });
    this.audit.push({
      key: definition.key,
      actor,
      reason,
      action: "register",
      at: new Date().toISOString(),
    });
  }

  get(key: string): FeatureFlagDefinition | null {
    const flag = this.flags.get(key);
    return flag ? { ...flag, audience: copyAudience(flag.audience) } : null;
  }

  list(): readonly FeatureFlagDefinition[] {
    return [...this.flags.values()]
      .sort((a, b) => a.key.localeCompare(b.key))
      .map((flag) => ({ ...flag, audience: copyAudience(flag.audience) }));
  }

  evaluate(key: string, context: FeatureFlagContext = {}): FeatureFlagEvaluation {
    const flag = this.flags.get(key);
    if (!flag) {
      return {
        key,
        enabled: false,
        reason: "invalid_definition",
        metricName: "unknown",
        expiresAt: null,
      };
    }
    return evaluateFeatureFlag(flag, context);
  }

  setEnabled(key: string, enabled: boolean, actor: string, reason: string): void {
    const flag = this.flags.get(key);
    if (!flag) throw new Error("feature flag not found");
    flag.enabled = enabled;
    flag.updatedAt = new Date().toISOString();
    this.audit.push({
      key,
      actor,
      reason,
      action: enabled ? "enable" : "disable",
      at: flag.updatedAt,
    });
  }

  setKillSwitch(key: string, killed: boolean, actor: string, reason: string): void {
    const flag = this.flags.get(key);
    if (!flag) throw new Error("feature flag not found");
    flag.killSwitch = killed;
    flag.updatedAt = new Date().toISOString();
    this.audit.push({ key, actor, reason, action: killed ? "kill" : "unkill", at: flag.updatedAt });
  }

  listAudit(): readonly FeatureFlagAuditEvent[] {
    return this.audit.map((event) => ({ ...event }));
  }
}

let schemaPromise: Promise<void> | null = null;

export async function ensureFeatureFlagSchema(): Promise<void> {
  if (!schemaPromise) {
    schemaPromise = (async () => {
      await ensureSchema();
      const database = sql();
      await database`
        CREATE TABLE IF NOT EXISTS feature_flags (
          key TEXT PRIMARY KEY,
          description TEXT NOT NULL,
          owner TEXT NOT NULL,
          enabled BOOLEAN NOT NULL DEFAULT FALSE,
          kill_switch BOOLEAN NOT NULL DEFAULT FALSE,
          audience JSONB NOT NULL,
          metric_name TEXT NOT NULL,
          expires_at TIMESTAMPTZ NOT NULL,
          updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
        )
      `;
      await database`
        CREATE TABLE IF NOT EXISTS feature_flag_audit (
          id BIGSERIAL PRIMARY KEY,
          key TEXT NOT NULL REFERENCES feature_flags(key) ON DELETE CASCADE,
          actor TEXT NOT NULL,
          reason TEXT NOT NULL,
          action TEXT NOT NULL CHECK (action IN ('register', 'enable', 'disable', 'kill', 'unkill')),
          at TIMESTAMPTZ NOT NULL DEFAULT now()
        )
      `;
    })().catch((error) => {
      schemaPromise = null;
      throw error;
    });
  }
  await schemaPromise;
}

export async function upsertFeatureFlag(definition: FeatureFlagDefinition): Promise<void> {
  validateFeatureFlag(definition);
  if (!dbAvailable()) throw new Error("feature flag persistence is unavailable");
  await ensureFeatureFlagSchema();
  const database = sql();
  await database`
    INSERT INTO feature_flags ${database({
      key: definition.key,
      description: definition.description,
      owner: definition.owner,
      enabled: definition.enabled,
      kill_switch: definition.killSwitch,
      audience: sql().json(definition.audience as never),
      metric_name: definition.metricName,
      expires_at: definition.expiresAt,
      updated_at: definition.updatedAt,
    })}
    ON CONFLICT (key) DO UPDATE SET
      description = EXCLUDED.description,
      owner = EXCLUDED.owner,
      enabled = EXCLUDED.enabled,
      kill_switch = EXCLUDED.kill_switch,
      audience = EXCLUDED.audience,
      metric_name = EXCLUDED.metric_name,
      expires_at = EXCLUDED.expires_at,
      updated_at = EXCLUDED.updated_at
  `;
}

export async function registerPersistedFeatureFlag(input: {
  definition: FeatureFlagDefinition;
  actor: string;
  reason: string;
}): Promise<FeatureFlagDefinition> {
  validateFeatureFlag(input.definition);
  const actor = input.actor.trim();
  const reason = input.reason.trim();
  if (!actor) throw new Error("feature flag actor is required");
  if (!reason) throw new Error("feature flag reason is required");
  if (reason.length > 300) throw new Error("feature flag reason is too long");
  if (!dbAvailable()) throw new Error("feature flag persistence is unavailable");
  await ensureFeatureFlagSchema();
  const database = sql();
  try {
    return await database.begin(async (tx) => {
      const rows = await tx<FeatureFlagRow[]>`
        INSERT INTO feature_flags ${tx({
          key: input.definition.key,
          description: input.definition.description,
          owner: input.definition.owner,
          enabled: false,
          kill_switch: false,
          audience: sql().json(input.definition.audience as never),
          metric_name: input.definition.metricName,
          expires_at: input.definition.expiresAt,
          updated_at: input.definition.updatedAt,
        })}
        RETURNING key, description, owner, enabled, kill_switch, audience, metric_name, expires_at, updated_at`;
      const row = rows[0];
      if (!row) throw new Error("feature flag not registered");
      await tx`
        INSERT INTO feature_flag_audit (key, actor, reason, action)
        VALUES (${input.definition.key}, ${actor}, ${reason}, ${"register"})`;
      return fromRow(row);
    });
  } catch (error) {
    if (String(error).includes("feature_flags_pkey")) {
      throw new Error("feature flag already exists");
    }
    throw error;
  }
}

export async function listPersistedFeatureFlags(): Promise<FeatureFlagDefinition[]> {
  if (!dbAvailable()) throw new Error("feature flag persistence is unavailable");
  await ensureFeatureFlagSchema();
  const database = sql();
  const rows = await database<FeatureFlagRow[]>`
    SELECT key, description, owner, enabled, kill_switch, audience, metric_name, expires_at, updated_at
    FROM feature_flags
    ORDER BY key ASC
  `;
  return rows.map(fromRow);
}

export async function listPersistedFeatureFlagAudit(limit = 30): Promise<FeatureFlagAuditEvent[]> {
  if (!dbAvailable()) throw new Error("feature flag persistence is unavailable");
  await ensureFeatureFlagSchema();
  const safeLimit = Math.max(1, Math.min(100, Math.trunc(limit)));
  const database = sql();
  const rows = await database<FeatureFlagAuditRow[]>`
    SELECT key, actor, reason, action, at
    FROM feature_flag_audit
    ORDER BY at DESC
    LIMIT ${safeLimit}
  `;
  return rows.map(fromAuditRow);
}

export async function setPersistedFeatureFlagState(input: {
  key: string;
  actor: string;
  reason: string;
  enabled?: boolean;
  killSwitch?: boolean;
}): Promise<FeatureFlagDefinition> {
  if (!FLAG_KEY.test(input.key)) throw new Error("invalid feature flag key");
  const actor = input.actor.trim();
  const reason = input.reason.trim();
  if (!actor) throw new Error("feature flag actor is required");
  if (!reason) throw new Error("feature flag reason is required");
  if (reason.length > 300) throw new Error("feature flag reason is too long");
  if (input.enabled === undefined && input.killSwitch === undefined) {
    throw new Error("feature flag state is unchanged");
  }
  if (!dbAvailable()) throw new Error("feature flag persistence is unavailable");
  await ensureFeatureFlagSchema();
  const database = sql();
  const rows = await database<FeatureFlagRow[]>`
    UPDATE feature_flags
    SET
      enabled = COALESCE(${input.enabled ?? null}, enabled),
      kill_switch = COALESCE(${input.killSwitch ?? null}, kill_switch),
      updated_at = now()
    WHERE key = ${input.key}
    RETURNING key, description, owner, enabled, kill_switch, audience, metric_name, expires_at, updated_at
  `;
  const row = rows[0];
  if (!row) throw new Error("feature flag not found");
  const definition = fromRow(row);
  const actions: FeatureFlagAuditEvent["action"][] = [];
  if (input.enabled !== undefined) actions.push(input.enabled ? "enable" : "disable");
  if (input.killSwitch !== undefined) actions.push(input.killSwitch ? "kill" : "unkill");
  for (const action of actions) {
    await database`
      INSERT INTO feature_flag_audit (key, actor, reason, action)
      VALUES (${input.key}, ${actor}, ${reason}, ${action})
    `;
  }
  return definition;
}
