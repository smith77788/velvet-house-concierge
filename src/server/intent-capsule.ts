import crypto from "node:crypto";

/**
 * Intent Capsule is the short-lived handoff between a guest, the concierge
 * and the search layer. It stores only structured search intent; it is not a
 * transcript, a profile, a contact record or a payment instruction.
 */

export const INTENT_KINDS = ["city", "date_window", "language", "duration", "locale"] as const;
export type IntentKind = (typeof INTENT_KINDS)[number];
export type IntentSource = "user" | "concierge" | "manager";
export type IntentVisibility = "private" | "manager" | "shared";
export type IntentViewer = "owner" | "manager" | "system";

export type IntentValue =
  | { kind: "city"; citySlug: string }
  | { kind: "date_window"; from: string; to: string }
  | { kind: "language"; language: string }
  | { kind: "duration"; value: string }
  | { kind: "locale"; locale: "ru" | "en" | "ar" };

export type IntentField = {
  id: string;
  value: IntentValue;
  source: IntentSource;
  visibility: IntentVisibility;
  confidence: number;
  capturedAt: string;
  expiresAt: string;
  revokedAt: string | null;
};

export type IntentCapsule = {
  id: string;
  ownerKey: string;
  revision: number;
  createdAt: string;
  expiresAt: string;
  revokedAt: string | null;
  fields: IntentField[];
};

export type IntentConstraints = {
  capsuleId: string;
  revision: number;
  expiresAt: string;
  fields: Array<IntentField & { needsConfirmation: boolean }>;
  missing: IntentKind[];
  ambiguous: IntentKind[];
};

export type IntentMutationError =
  "INVALID_CAPSULE" | "EXPIRED" | "REVOKED" | "STALE_REVISION" | "INVALID_FIELD" | "DUPLICATE_KIND";

export const INTENT_CAPSULE_MAX_TTL_MS = 24 * 60 * 60 * 1000;
export const INTENT_FIELD_MAX_TTL_MS = 24 * 60 * 60 * 1000;

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const SLUG_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const ID_RE = /^[A-Za-z0-9][A-Za-z0-9._:-]{7,127}$/;

function validIso(value: string): boolean {
  return Number.isFinite(Date.parse(value));
}

function validDate(value: string): boolean {
  if (!DATE_RE.test(value)) return false;
  const parsed = new Date(`${value}T12:00:00.000Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

function validConfidence(value: number): boolean {
  return Number.isFinite(value) && value >= 0 && value <= 1;
}

function validText(value: unknown, max: number): value is string {
  return typeof value === "string" && value.trim().length > 0 && value.length <= max;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

function fieldValue(value: unknown): IntentValue | null {
  if (!isRecord(value) || typeof value.kind !== "string") return null;
  if (value.kind === "city") {
    return validText(value.citySlug, 80) && SLUG_RE.test(value.citySlug)
      ? { kind: "city", citySlug: value.citySlug.trim().toLowerCase() }
      : null;
  }
  if (value.kind === "date_window") {
    if (!validText(value.from, 10) || !validText(value.to, 10)) return null;
    return validDate(value.from) && validDate(value.to) && value.from <= value.to
      ? { kind: "date_window", from: value.from, to: value.to }
      : null;
  }
  if (value.kind === "language") {
    return validText(value.language, 80)
      ? { kind: "language", language: value.language.trim().slice(0, 80) }
      : null;
  }
  if (value.kind === "duration") {
    return validText(value.value, 80)
      ? { kind: "duration", value: value.value.trim().slice(0, 80) }
      : null;
  }
  if (value.kind === "locale") {
    return value.locale === "ru" || value.locale === "en" || value.locale === "ar"
      ? { kind: "locale", locale: value.locale }
      : null;
  }
  return null;
}

function nowIso(now: Date): string {
  if (Number.isNaN(now.getTime())) throw new Error("invalid now");
  return now.toISOString();
}

function capsuleIsLive(capsule: IntentCapsule, now: Date): boolean {
  return (
    capsule.revokedAt === null &&
    validIso(capsule.expiresAt) &&
    Date.parse(capsule.expiresAt) > now.getTime()
  );
}

function fieldIsLive(field: IntentField, now: Date): boolean {
  return (
    field.revokedAt === null &&
    validIso(field.expiresAt) &&
    Date.parse(field.expiresAt) > now.getTime()
  );
}

function cloneField(field: IntentField): IntentField {
  return { ...field, value: { ...field.value } as IntentValue };
}

function cloneCapsule(capsule: IntentCapsule): IntentCapsule {
  return { ...capsule, fields: capsule.fields.map(cloneField) };
}

function mutationError(error: IntentMutationError): never {
  throw new Error(error);
}

export function createIntentCapsule(input: {
  ownerKey: string;
  now?: Date;
  ttlMs?: number;
  id?: string;
}): IntentCapsule {
  const now = input.now ?? new Date();
  if (!validText(input.ownerKey, 160)) mutationError("INVALID_CAPSULE");
  const ttl = input.ttlMs ?? 30 * 60 * 1000;
  if (!Number.isInteger(ttl) || ttl < 1 || ttl > INTENT_CAPSULE_MAX_TTL_MS)
    mutationError("INVALID_CAPSULE");
  const id = input.id ?? `intent-${crypto.randomUUID()}`;
  if (!ID_RE.test(id)) mutationError("INVALID_CAPSULE");
  const createdAt = nowIso(now);
  return {
    id,
    ownerKey: input.ownerKey.trim(),
    revision: 1,
    createdAt,
    expiresAt: new Date(now.getTime() + ttl).toISOString(),
    revokedAt: null,
    fields: [],
  };
}

export function validateIntentCapsule(capsule: IntentCapsule): boolean {
  return (
    isRecord(capsule) &&
    ID_RE.test(capsule.id) &&
    validText(capsule.ownerKey, 160) &&
    Number.isInteger(capsule.revision) &&
    capsule.revision > 0 &&
    validIso(capsule.createdAt) &&
    validIso(capsule.expiresAt) &&
    capsule.revokedAt !== undefined &&
    (capsule.revokedAt === null || validIso(capsule.revokedAt)) &&
    Array.isArray(capsule.fields) &&
    capsule.fields.every((field) => {
      const value = fieldValue(field.value);
      return (
        isRecord(field) &&
        validText(field.id, 128) &&
        !!value &&
        field.source !== undefined &&
        ["user", "concierge", "manager"].includes(field.source) &&
        ["private", "manager", "shared"].includes(field.visibility) &&
        validConfidence(field.confidence) &&
        validIso(field.capturedAt) &&
        validIso(field.expiresAt) &&
        (field.revokedAt === null || validIso(field.revokedAt))
      );
    })
  );
}

export function upsertIntentField(
  capsule: IntentCapsule,
  input: {
    expectedRevision: number;
    value: unknown;
    source: IntentSource;
    visibility: IntentVisibility;
    confidence: number;
    now?: Date;
    ttlMs?: number;
    fieldId?: string;
  },
): IntentCapsule {
  const now = input.now ?? new Date();
  if (!validateIntentCapsule(capsule)) mutationError("INVALID_CAPSULE");
  if (!capsuleIsLive(capsule, now)) mutationError(capsule.revokedAt ? "REVOKED" : "EXPIRED");
  if (input.expectedRevision !== capsule.revision) mutationError("STALE_REVISION");
  const value = fieldValue(input.value);
  const ttl = input.ttlMs ?? Math.min(15 * 60 * 1000, INTENT_FIELD_MAX_TTL_MS);
  if (
    !value ||
    !validConfidence(input.confidence) ||
    !Number.isInteger(ttl) ||
    ttl < 1 ||
    ttl > INTENT_FIELD_MAX_TTL_MS
  )
    mutationError("INVALID_FIELD");
  const existing = capsule.fields.find(
    (field) => field.value.kind === value.kind && field.revokedAt === null,
  );
  if (existing) mutationError("DUPLICATE_KIND");
  const expiresAt = new Date(
    Math.min(now.getTime() + ttl, Date.parse(capsule.expiresAt)),
  ).toISOString();
  const field: IntentField = {
    id: input.fieldId ?? `field-${crypto.randomUUID()}`,
    value,
    source: input.source,
    visibility: input.visibility,
    confidence: Math.round(input.confidence * 100) / 100,
    capturedAt: nowIso(now),
    expiresAt,
    revokedAt: null,
  };
  if (!ID_RE.test(field.id)) mutationError("INVALID_FIELD");
  return {
    ...cloneCapsule(capsule),
    revision: capsule.revision + 1,
    fields: [...capsule.fields.map(cloneField), field],
  };
}

export function revokeIntentField(
  capsule: IntentCapsule,
  input: { expectedRevision: number; fieldId: string; now?: Date },
): IntentCapsule {
  const now = input.now ?? new Date();
  if (!validateIntentCapsule(capsule)) mutationError("INVALID_CAPSULE");
  if (!capsuleIsLive(capsule, now)) mutationError(capsule.revokedAt ? "REVOKED" : "EXPIRED");
  if (input.expectedRevision !== capsule.revision) mutationError("STALE_REVISION");
  if (!capsule.fields.some((field) => field.id === input.fieldId && field.revokedAt === null))
    mutationError("INVALID_FIELD");
  return {
    ...cloneCapsule(capsule),
    revision: capsule.revision + 1,
    fields: capsule.fields.map((field) =>
      field.id === input.fieldId
        ? { ...cloneField(field), revokedAt: nowIso(now) }
        : cloneField(field),
    ),
  };
}

export function revokeIntentCapsule(capsule: IntentCapsule, now = new Date()): IntentCapsule {
  if (!validateIntentCapsule(capsule)) mutationError("INVALID_CAPSULE");
  if (capsule.revokedAt !== null) return cloneCapsule(capsule);
  return { ...cloneCapsule(capsule), revision: capsule.revision + 1, revokedAt: nowIso(now) };
}

export function projectIntentCapsule(
  capsule: IntentCapsule,
  viewer: IntentViewer,
  now = new Date(),
): IntentConstraints {
  if (!validateIntentCapsule(capsule)) mutationError("INVALID_CAPSULE");
  const visible = capsuleIsLive(capsule, now)
    ? capsule.fields.filter((field) => {
        if (!fieldIsLive(field, now)) return false;
        if (viewer === "owner") return true;
        if (viewer === "manager") return field.visibility !== "private";
        return field.visibility === "shared";
      })
    : [];
  const fields = visible.map((field) => ({
    ...cloneField(field),
    needsConfirmation: field.confidence < 0.8 || field.source !== "user",
  }));
  const present = new Set(fields.map((field) => field.value.kind));
  const missing = INTENT_KINDS.filter((kind) => !present.has(kind));
  const ambiguous = fields
    .filter((field) => field.needsConfirmation)
    .map((field) => field.value.kind);
  return {
    capsuleId: capsule.id,
    revision: capsule.revision,
    expiresAt: capsule.expiresAt,
    fields,
    missing,
    ambiguous: [...new Set(ambiguous)],
  };
}

function sortedKeys(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sortedKeys);
  if (!value || typeof value !== "object") return value;
  return Object.fromEntries(
    Object.keys(value)
      .sort()
      .map((key) => [key, sortedKeys((value as Record<string, unknown>)[key])]),
  );
}

function capsuleHash(capsule: IntentCapsule, canonical: boolean): string {
  const projection = projectIntentCapsule(capsule, "system", new Date(capsule.createdAt));
  const body = { id: capsule.id, revision: capsule.revision, fields: projection.fields };
  return crypto
    .createHash("sha256")
    .update(JSON.stringify(canonical ? sortedKeys(body) : body))
    .digest("hex");
}

// Sorted keys: a capsule read back from JSONB has its keys reordered.
export function intentCapsuleFingerprint(capsule: IntentCapsule): string {
  return capsuleHash(capsule, true);
}

/** How revisions stored before the sorted-key hash were fingerprinted. */
export function legacyIntentCapsuleFingerprint(capsule: IntentCapsule): string {
  return capsuleHash(capsule, false);
}
