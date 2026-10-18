const FEATURE_ROLLOUT_KEY = /^[a-z][a-z0-9]*(?:[._-][a-z0-9]+)*$/;

export type FeatureRolloutAudience =
  | { readonly kind: "all" }
  | { readonly kind: "users"; readonly userIds: readonly string[] }
  | { readonly kind: "roles"; readonly roles: readonly string[] }
  | { readonly kind: "percentage"; readonly percent: number };

/**
 * A rollout definition is intentionally declarative. It has no persistence,
 * operator mutation, or production-flow integration responsibilities.
 */
export type FeatureRolloutDefinition = {
  readonly key: string;
  readonly owner: string;
  readonly default: boolean;
  readonly audience: FeatureRolloutAudience;
  readonly expiresAt: string;
  readonly metricsKey: string;
  readonly killSwitch: boolean;
};

export type FeatureRolloutContext = {
  readonly subjectId?: string | null;
  readonly roles?: readonly string[];
  /** Required so evaluation is pure and can be tested without a wall clock. */
  readonly now: Date;
};

export type FeatureRolloutEvaluation = {
  readonly key: string;
  readonly enabled: boolean;
  readonly reason:
    | "enabled"
    | "default_off"
    | "audience_mismatch"
    | "expired"
    | "killed"
    | "invalid_definition"
    | "invalid_context"
    | "unknown_flag";
  readonly metricsKey: string | null;
  readonly expiresAt: string | null;
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function isStringArray(value: unknown): value is readonly string[] {
  return Array.isArray(value) && value.every((item) => typeof item === "string");
}

function validateAudience(audience: unknown): void {
  if (!isRecord(audience) || typeof audience.kind !== "string") {
    throw new Error("feature rollout audience is required");
  }

  switch (audience.kind) {
    case "all":
      return;
    case "users":
      if (
        !isStringArray(audience.userIds) ||
        audience.userIds.some((userId) => userId.trim().length === 0)
      ) {
        throw new Error("feature rollout user audience is invalid");
      }
      return;
    case "roles":
      if (
        !isStringArray(audience.roles) ||
        audience.roles.some((role) => role.trim().length === 0)
      ) {
        throw new Error("feature rollout role audience is invalid");
      }
      return;
    case "percentage":
      if (
        typeof audience.percent !== "number" ||
        !Number.isInteger(audience.percent) ||
        audience.percent < 0 ||
        audience.percent > 100
      ) {
        throw new Error("feature rollout percentage must be an integer from 0 to 100");
      }
      return;
    default:
      throw new Error("feature rollout audience kind is invalid");
  }
}

/** Throws for malformed definitions; callers can use evaluation to fail closed. */
export function validateFeatureRolloutDefinition(
  definition: unknown,
): asserts definition is FeatureRolloutDefinition {
  if (!isRecord(definition)) throw new Error("feature rollout definition is required");
  if (typeof definition.key !== "string" || !FEATURE_ROLLOUT_KEY.test(definition.key)) {
    throw new Error("feature rollout key is invalid");
  }
  if (typeof definition.owner !== "string" || definition.owner.trim().length === 0) {
    throw new Error("feature rollout owner is required");
  }
  if (typeof definition.default !== "boolean") {
    throw new Error("feature rollout default must be boolean");
  }
  if (
    typeof definition.expiresAt !== "string" ||
    !Number.isFinite(Date.parse(definition.expiresAt))
  ) {
    throw new Error("feature rollout expiry must be an ISO timestamp");
  }
  if (typeof definition.metricsKey !== "string" || definition.metricsKey.trim().length === 0) {
    throw new Error("feature rollout metrics key is required");
  }
  if (typeof definition.killSwitch !== "boolean") {
    throw new Error("feature rollout kill switch must be boolean");
  }
  validateAudience(definition.audience);
}

function stableBucket(value: string): number {
  let hash = 2166136261;
  for (const character of value) {
    hash ^= character.charCodeAt(0);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0) % 100;
}

function hasSubject(context: FeatureRolloutContext): context is FeatureRolloutContext & {
  readonly subjectId: string;
} {
  return typeof context.subjectId === "string" && context.subjectId.trim().length > 0;
}

function audienceMatches(
  definition: FeatureRolloutDefinition,
  context: FeatureRolloutContext,
): boolean {
  const audience = definition.audience;
  switch (audience.kind) {
    case "all":
      return true;
    case "users":
      return hasSubject(context) && audience.userIds.includes(context.subjectId);
    case "roles":
      return (context.roles ?? []).some((role) => audience.roles.includes(role));
    case "percentage":
      return (
        hasSubject(context) &&
        stableBucket(`${definition.key}:${context.subjectId}`) < audience.percent
      );
  }
}

function invalidDefinitionEvaluation(definition: unknown): FeatureRolloutEvaluation {
  const record = isRecord(definition) ? definition : undefined;
  return {
    key: typeof record?.key === "string" ? record.key : "unknown",
    enabled: false,
    reason: "invalid_definition",
    metricsKey: typeof record?.metricsKey === "string" ? record.metricsKey : null,
    expiresAt: typeof record?.expiresAt === "string" ? record.expiresAt : null,
  };
}

function disabledEvaluation(
  definition: FeatureRolloutDefinition,
  reason: FeatureRolloutEvaluation["reason"],
): FeatureRolloutEvaluation {
  return {
    key: definition.key,
    enabled: false,
    reason,
    metricsKey: definition.metricsKey,
    expiresAt: definition.expiresAt,
  };
}

export function evaluateFeatureRollout(
  definition: FeatureRolloutDefinition,
  context: FeatureRolloutContext,
): FeatureRolloutEvaluation {
  try {
    validateFeatureRolloutDefinition(definition);
  } catch {
    return invalidDefinitionEvaluation(definition);
  }

  if (!(context?.now instanceof Date) || !Number.isFinite(context.now.getTime())) {
    return disabledEvaluation(definition, "invalid_context");
  }
  if (definition.killSwitch) return disabledEvaluation(definition, "killed");
  if (context.now.getTime() >= Date.parse(definition.expiresAt)) {
    return disabledEvaluation(definition, "expired");
  }
  if (!audienceMatches(definition, context)) {
    return disabledEvaluation(definition, "audience_mismatch");
  }
  if (!definition.default) return disabledEvaluation(definition, "default_off");

  return {
    key: definition.key,
    enabled: true,
    reason: "enabled",
    metricsKey: definition.metricsKey,
    expiresAt: definition.expiresAt,
  };
}

function cloneDefinition(definition: FeatureRolloutDefinition): FeatureRolloutDefinition {
  return {
    ...definition,
    audience:
      definition.audience.kind === "users"
        ? { kind: "users", userIds: [...definition.audience.userIds] }
        : definition.audience.kind === "roles"
          ? { kind: "roles", roles: [...definition.audience.roles] }
          : { ...definition.audience },
  };
}

/** A pure in-memory registry for evaluating an explicit rollout snapshot. */
export class FeatureRolloutRegistry {
  private readonly definitions = new Map<string, FeatureRolloutDefinition>();

  constructor(definitions: readonly FeatureRolloutDefinition[] = []) {
    for (const definition of definitions) this.register(definition);
  }

  register(definition: FeatureRolloutDefinition): void {
    validateFeatureRolloutDefinition(definition);
    if (this.definitions.has(definition.key)) {
      throw new Error(`feature rollout already registered: ${definition.key}`);
    }
    this.definitions.set(definition.key, cloneDefinition(definition));
  }

  get(key: string): FeatureRolloutDefinition | null {
    const definition = this.definitions.get(key);
    return definition ? cloneDefinition(definition) : null;
  }

  evaluate(key: string, context: FeatureRolloutContext): FeatureRolloutEvaluation {
    const definition = this.definitions.get(key);
    if (!definition) {
      return {
        key,
        enabled: false,
        reason: "unknown_flag",
        metricsKey: null,
        expiresAt: null,
      };
    }
    return evaluateFeatureRollout(definition, context);
  }
}

export function createFeatureRolloutRegistry(
  definitions: readonly FeatureRolloutDefinition[] = [],
): FeatureRolloutRegistry {
  return new FeatureRolloutRegistry(definitions);
}
