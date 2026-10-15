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
    | "enabled"
    | "disabled"
    | "killed"
    | "expired"
    | "audience_mismatch"
    | "invalid_definition";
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
    this.flags.set(definition.key, { ...definition, audience: { ...definition.audience } });
    this.audit.push({ key: definition.key, actor, reason, action: "register", at: new Date().toISOString() });
  }

  get(key: string): FeatureFlagDefinition | null {
    const flag = this.flags.get(key);
    return flag ? { ...flag, audience: { ...flag.audience } } : null;
  }

  evaluate(key: string, context: FeatureFlagContext = {}): FeatureFlagEvaluation {
    const flag = this.flags.get(key);
    if (!flag) {
      return { key, enabled: false, reason: "invalid_definition", metricName: "unknown", expiresAt: null };
    }
    return evaluateFeatureFlag(flag, context);
  }

  setEnabled(key: string, enabled: boolean, actor: string, reason: string): void {
    const flag = this.flags.get(key);
    if (!flag) throw new Error("feature flag not found");
    flag.enabled = enabled;
    flag.updatedAt = new Date().toISOString();
    this.audit.push({ key, actor, reason, action: enabled ? "enable" : "disable", at: flag.updatedAt });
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
      audience: JSON.stringify(definition.audience),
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

