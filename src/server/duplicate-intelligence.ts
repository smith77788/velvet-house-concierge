import crypto from "node:crypto";
import { dbAvailable, ensureSchema, sql } from "./db";

/**
 * Duplicate Intelligence is deliberately a decision-support boundary. It
 * compares already extracted profile data and fingerprints; it never edits a
 * profile, deletes a record, or calls a merge operation.
 */

export type DuplicateRecord = {
  id: string;
  name?: string | null;
  age?: number | null;
  city?: string | readonly string[] | null;
  languages?: readonly string[] | null;
  interests?: readonly string[] | null;
  shortIntro?: string | null;
  bio?: string | null;
  /** Normalized private contact values; never shown in the admin candidate. */
  contacts?: readonly string[] | null;
  /** Confirmed identity-link keys; raw identifiers never leave this module. */
  confirmedIdentityLinks?: readonly string[] | null;
  /** Existing dHash/pHash-style hexadecimal fingerprints, not image bytes. */
  photoFingerprints?: readonly string[] | null;
};

export type DuplicateField =
  "name" | "age" | "city" | "languages" | "interests" | "short_intro" | "bio" | "photos";

export type DuplicateFieldDiff = {
  field: DuplicateField;
  left: string;
  right: string;
  similarity: number;
  weight: number;
  explanation: string;
};

export type PhotoFingerprintComparison = {
  leftIndex: number;
  rightIndex: number;
  distance: number;
  bits: number;
  similarity: number;
};

export type DuplicateRecommendation = "review" | "no_match";

export type DuplicateAssessment = {
  leftId: string;
  rightId: string;
  reviewKey: string;
  leftContentFingerprint: string;
  rightContentFingerprint: string;
  contentFingerprintMatch: boolean;
  contactsMatch: boolean;
  confirmedIdentityLinksMatch: boolean;
  photo: PhotoFingerprintComparison | null;
  score: number;
  reviewThreshold: number;
  recommendation: DuplicateRecommendation;
  reasons: string[];
  fieldDiffs: DuplicateFieldDiff[];
};

export type DuplicateDecision = "merge" | "keep" | "reject";

export type DuplicateAuditPayload = {
  schemaVersion: 1;
  event: "duplicate_intelligence.review";
  reviewKey: string;
  candidateIds: [string, string];
  decision: DuplicateDecision;
  score: number;
  recommendation: DuplicateRecommendation;
  contentFingerprintMatch: boolean;
  contactsMatch: boolean;
  confirmedIdentityLinksMatch: boolean;
  photoSimilarity: number | null;
  photoDistance: number | null;
  fields: Array<Pick<DuplicateFieldDiff, "field" | "similarity" | "weight">>;
  /** Explicit guard visible in every persisted decision. */
  autoMerged: false;
  execution: "not_executed";
};

export type DuplicateReviewState = {
  reviewKey: string;
  leftId: string;
  rightId: string;
  decision: DuplicateDecision;
  actor: string;
  idempotencyKey: string;
  createdAt: string;
  audit: DuplicateAuditPayload;
};

export type PersistedDuplicateDecision = {
  state: DuplicateReviewState;
  replayed: boolean;
};

export interface DuplicateReviewStateAdapter {
  getLatest(reviewKey: string): Promise<DuplicateReviewState | null>;
  persistDecision(state: DuplicateReviewState): Promise<PersistedDuplicateDecision>;
}

export class DuplicateReviewStorageError extends Error {
  constructor(message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = "DuplicateReviewStorageError";
  }
}

export const DUPLICATE_REVIEW_EVENT = "duplicate_intelligence.review";
export const DUPLICATE_REVIEW_THRESHOLD = 0.62;

const FIELD_WEIGHTS: Record<DuplicateField, number> = {
  name: 0.2,
  age: 0.1,
  city: 0.15,
  languages: 0.1,
  interests: 0.05,
  short_intro: 0.15,
  bio: 0.1,
  photos: 0.15,
};

/** Canonical text used for comparisons and fingerprints, with no raw text persisted. */
export function normalizeDuplicateText(value: unknown): string {
  return String(value ?? "")
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .normalize("NFKC")
    .toLocaleLowerCase("en-US")
    .split("")
    .map((character) => {
      const code = character.charCodeAt(0);
      return code <= 0x1f || code === 0x7f ? " " : character;
    })
    .join("")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim()
    .replace(/\s+/g, " ");
}

export function normalizeDuplicateList(
  value: string | readonly string[] | null | undefined,
): string[] {
  const values = Array.isArray(value) ? value : value == null ? [] : [value];
  return [...new Set(values.map(normalizeDuplicateText).filter(Boolean))].sort((a, b) =>
    a.localeCompare(b, "en"),
  );
}

/** Normalize contact values for exact identity checks without persisting them. */
export function normalizeDuplicateContacts(value: readonly string[] | null | undefined): string[] {
  return [...new Set((value ?? []).map(normalizeDuplicateText).filter(Boolean))].sort((a, b) =>
    a.localeCompare(b, "en"),
  );
}

/** Normalize opaque, already-confirmed identity-link keys without persisting them. */
export function normalizeDuplicateIdentityLinks(
  value: readonly string[] | null | undefined,
): string[] {
  return [...new Set((value ?? []).map(normalizeDuplicateText).filter(Boolean))].sort((a, b) =>
    a.localeCompare(b, "en"),
  );
}

function canonicalRecord(record: DuplicateRecord) {
  return {
    name: normalizeDuplicateText(record.name),
    age: Number.isFinite(record.age) ? record.age : null,
    city: normalizeDuplicateList(record.city),
    languages: normalizeDuplicateList(record.languages),
    interests: normalizeDuplicateList(record.interests),
    shortIntro: normalizeDuplicateText(record.shortIntro),
    bio: normalizeDuplicateText(record.bio),
  };
}

function sha256(value: string): string {
  return crypto.createHash("sha256").update(value, "utf8").digest("hex");
}

/** Content-only fingerprint. IDs, source metadata and photos are intentionally excluded. */
export function duplicateContentFingerprint(record: DuplicateRecord): string {
  return sha256(JSON.stringify(canonicalRecord(record)));
}

export function duplicateReviewKey(leftId: string, rightId: string): string {
  const left = normalizeDuplicateText(leftId);
  const right = normalizeDuplicateText(rightId);
  if (!left || !right || left === right) throw new Error("DUPLICATE_PAIR_INVALID");
  return `duplicate:${[left, right].sort().join(":")}`;
}

function validHexFingerprint(value: string): string | null {
  const normalized = value.trim().toLocaleLowerCase("en-US");
  return normalized.length > 0 && normalized.length % 2 === 0 && /^[0-9a-f]+$/.test(normalized)
    ? normalized
    : null;
}

/** Returns null rather than guessing when fingerprints are malformed or incompatible. */
export function hammingDistanceHex(left: string, right: string): number | null {
  const a = validHexFingerprint(left);
  const b = validHexFingerprint(right);
  if (!a || !b || a.length !== b.length) return null;
  let distance = 0;
  for (let index = 0; index < a.length; index += 1) {
    let xor = Number.parseInt(a[index], 16) ^ Number.parseInt(b[index], 16);
    while (xor) {
      distance += xor & 1;
      xor >>>= 1;
    }
  }
  return distance;
}

export function comparePhotoFingerprints(
  left: readonly string[] | null | undefined,
  right: readonly string[] | null | undefined,
): PhotoFingerprintComparison | null {
  const a = (left ?? [])
    .map(validHexFingerprint)
    .filter((value): value is string => Boolean(value));
  const b = (right ?? [])
    .map(validHexFingerprint)
    .filter((value): value is string => Boolean(value));
  let best: PhotoFingerprintComparison | null = null;
  for (let leftIndex = 0; leftIndex < a.length; leftIndex += 1) {
    for (let rightIndex = 0; rightIndex < b.length; rightIndex += 1) {
      const distance = hammingDistanceHex(a[leftIndex], b[rightIndex]);
      if (distance === null) continue;
      const bits = a[leftIndex].length * 4;
      const candidate = {
        leftIndex,
        rightIndex,
        distance,
        bits,
        similarity: bits === 0 ? 0 : 1 - distance / bits,
      };
      if (!best || candidate.similarity > best.similarity) best = candidate;
    }
  }
  return best;
}

function tokenSimilarity(left: string, right: string): number {
  if (!left || !right) return 0;
  if (left === right) return 1;
  const a = new Set(left.split(" "));
  const b = new Set(right.split(" "));
  const intersection = [...a].filter((token) => b.has(token)).length;
  const union = new Set([...a, ...b]).size;
  return union === 0 ? 0 : intersection / union;
}

function levenshteinSimilarity(left: string, right: string): number {
  if (!left || !right) return 0;
  const previous = Array.from({ length: right.length + 1 }, (_, index) => index);
  for (let row = 1; row <= left.length; row += 1) {
    let diagonal = previous[0];
    previous[0] = row;
    for (let column = 1; column <= right.length; column += 1) {
      const above = previous[column];
      previous[column] = Math.min(
        previous[column] + 1,
        previous[column - 1] + 1,
        diagonal + (left[row - 1] === right[column - 1] ? 0 : 1),
      );
      diagonal = above;
    }
  }
  return 1 - previous[right.length] / Math.max(left.length, right.length);
}

function textSimilarity(left: string, right: string): number {
  return Math.max(tokenSimilarity(left, right), levenshteinSimilarity(left, right));
}

function listSimilarity(left: string[], right: string[]): number {
  if (!left.length || !right.length) return 0;
  const a = new Set(left);
  const b = new Set(right);
  return [...a].filter((item) => b.has(item)).length / new Set([...a, ...b]).size;
}

function contactsMatch(
  left: readonly string[] | null | undefined,
  right: readonly string[] | null | undefined,
): boolean {
  const a = new Set(normalizeDuplicateContacts(left));
  if (!a.size) return false;
  return normalizeDuplicateContacts(right).some((value) => a.has(value));
}

function confirmedIdentityLinksMatch(
  left: readonly string[] | null | undefined,
  right: readonly string[] | null | undefined,
): boolean {
  const a = new Set(normalizeDuplicateIdentityLinks(left));
  if (!a.size) return false;
  return normalizeDuplicateIdentityLinks(right).some((value) => a.has(value));
}

function ageSimilarity(left: number | null | undefined, right: number | null | undefined): number {
  if (left == null || right == null || !Number.isFinite(left) || !Number.isFinite(right)) return 0;
  if (left === right) return 1;
  const distance = Math.abs(left - right);
  return distance > 5 ? 0 : Math.max(0, 1 - distance / 8);
}

function display(value: string | number | null | undefined, limit = 120): string {
  const text = value == null ? "" : String(value);
  return text.length > limit ? `${text.slice(0, limit)}…` : text;
}

function field(
  name: DuplicateField,
  left: string,
  right: string,
  similarity: number,
  explanation: string,
): DuplicateFieldDiff {
  return {
    field: name,
    left: display(left),
    right: display(right),
    similarity: Number(similarity.toFixed(4)),
    weight: FIELD_WEIGHTS[name],
    explanation,
  };
}

/**
 * Compare two records using only deterministic evidence. The returned score is
 * a review priority, not an identity claim and never authorises a merge.
 */
export function assessDuplicate(
  left: DuplicateRecord,
  right: DuplicateRecord,
): DuplicateAssessment {
  const leftId = String(left.id).trim();
  const rightId = String(right.id).trim();
  const reviewKey = duplicateReviewKey(leftId, rightId);
  const a = canonicalRecord(left);
  const b = canonicalRecord(right);
  const photo = comparePhotoFingerprints(left.photoFingerprints, right.photoFingerprints);
  const contentFingerprintMatch =
    duplicateContentFingerprint(left) === duplicateContentFingerprint(right);
  const contactsMatchResult = contactsMatch(left.contacts, right.contacts);
  const confirmedIdentityLinksMatchResult = confirmedIdentityLinksMatch(
    left.confirmedIdentityLinks,
    right.confirmedIdentityLinks,
  );
  const fieldDiffs = [
    field("name", a.name, b.name, textSimilarity(a.name, b.name), "normalized name similarity"),
    field("age", display(a.age), display(b.age), ageSimilarity(a.age, b.age), "age proximity"),
    field(
      "city",
      a.city.join(", "),
      b.city.join(", "),
      listSimilarity(a.city, b.city),
      "city overlap",
    ),
    field(
      "languages",
      a.languages.join(", "),
      b.languages.join(", "),
      listSimilarity(a.languages, b.languages),
      "language overlap",
    ),
    field(
      "interests",
      a.interests.join(", "),
      b.interests.join(", "),
      listSimilarity(a.interests, b.interests),
      "interest overlap",
    ),
    field(
      "short_intro",
      a.shortIntro,
      b.shortIntro,
      textSimilarity(a.shortIntro, b.shortIntro),
      "short introduction similarity",
    ),
    field("bio", a.bio, b.bio, textSimilarity(a.bio, b.bio), "bio similarity"),
    field(
      "photos",
      `${(left.photoFingerprints ?? []).length} fingerprint(s)`,
      `${(right.photoFingerprints ?? []).length} fingerprint(s)`,
      photo?.similarity ?? 0,
      photo
        ? `best photo distance ${photo.distance}/${photo.bits} bits`
        : "no comparable photo fingerprints",
    ),
  ];
  const score = Number(
    fieldDiffs.reduce((total, item) => total + item.similarity * item.weight, 0).toFixed(4),
  );
  // Text, city and language similarities are context for a human reviewer only.
  // They are deliberately not duplicate evidence: only a photo match, an exact
  // contact match, or a confirmed identity link can enter the review queue.
  const recommendation: DuplicateRecommendation =
    contactsMatchResult || confirmedIdentityLinksMatchResult || (photo?.similarity ?? 0) >= 0.9
      ? "review"
      : "no_match";
  const reasons = [
    contactsMatchResult ? "matching model contact" : null,
    confirmedIdentityLinksMatchResult ? "matching confirmed identity link" : null,
    photo && photo.similarity >= 0.9
      ? `near-identical photo (${photo.distance}/${photo.bits} bits)`
      : null,
  ].filter((reason): reason is string => Boolean(reason));
  return {
    leftId,
    rightId,
    reviewKey,
    leftContentFingerprint: duplicateContentFingerprint(left),
    rightContentFingerprint: duplicateContentFingerprint(right),
    contentFingerprintMatch,
    contactsMatch: contactsMatchResult,
    confirmedIdentityLinksMatch: confirmedIdentityLinksMatchResult,
    photo,
    score,
    reviewThreshold: DUPLICATE_REVIEW_THRESHOLD,
    recommendation,
    reasons,
    fieldDiffs,
  };
}

/**
 * Index pairs that share a review signal: a contact, a confirmed identity
 * link, or a photo fingerprint close enough for similarity >= 0.9. Two
 * fingerprints of n hex digits that differ in at most d = floor(0.4n) bits
 * differ in at most d digits, so cut into d + 1 segments they share at least
 * one identical segment (pigeonhole): bucketing by segment finds every such
 * pair without comparing all of them. A superset of the pairs that
 * assessDuplicate recommends for review; it decides the rest.
 */
export function reviewCandidatePairs(records: readonly DuplicateRecord[]): Array<[number, number]> {
  const buckets = new Map<string, number[]>();
  const add = (key: string, index: number) => {
    const list = buckets.get(key);
    if (!list) buckets.set(key, [index]);
    else if (list[list.length - 1] !== index) list.push(index);
  };
  records.forEach((record, index) => {
    for (const contact of normalizeDuplicateContacts(record.contacts)) add(`c:${contact}`, index);
    for (const link of normalizeDuplicateIdentityLinks(record.confirmedIdentityLinks))
      add(`i:${link}`, index);
    for (const raw of record.photoFingerprints ?? []) {
      const hex = validHexFingerprint(raw);
      if (!hex) continue;
      const parts = Math.floor(hex.length * 0.4 + 1e-9) + 1;
      for (let part = 0; part < parts; part += 1) {
        const from = Math.floor((part * hex.length) / parts);
        const to = Math.floor(((part + 1) * hex.length) / parts);
        add(`p:${hex.length}:${part}:${hex.slice(from, to)}`, index);
      }
    }
  });
  const pairs = new Map<string, [number, number]>();
  for (const members of buckets.values()) {
    const unique = [...new Set(members)];
    for (let a = 0; a < unique.length; a += 1)
      for (let b = a + 1; b < unique.length; b += 1) {
        const pair: [number, number] =
          unique[a] < unique[b] ? [unique[a], unique[b]] : [unique[b], unique[a]];
        pairs.set(`${pair[0]}:${pair[1]}`, pair);
      }
  }
  return [...pairs.values()].sort((x, y) => x[0] - y[0] || x[1] - y[1]);
}

/**
 * Build a deterministic review queue from already loaded records.
 *
 * This is intentionally a bounded, read-only scan: it ranks possible pairs
 * but never changes publication state and never treats a score as identity
 * proof. Callers can persist only an explicit human decision afterwards.
 */
export function reviewableDuplicatePairs(
  records: readonly DuplicateRecord[],
  limit = 100,
): DuplicateAssessment[] {
  if (!Number.isInteger(limit) || limit <= 0) return [];
  const ordered = [...records].sort((a, b) => String(a.id).localeCompare(String(b.id)));
  const assessments: DuplicateAssessment[] = [];
  // Only pairs that can reach "review" are assessed in full. Comparing every
  // pair (with Levenshtein over bios) froze the whole server, site and bot,
  // for minutes once the catalogue had a few hundred profiles.
  for (const [leftIndex, rightIndex] of reviewCandidatePairs(ordered)) {
    const left = ordered[leftIndex];
    const right = ordered[rightIndex];
    // The cheap signals first: a shared photo segment is often a coincidence.
    if (
      !contactsMatch(left.contacts, right.contacts) &&
      !confirmedIdentityLinksMatch(left.confirmedIdentityLinks, right.confirmedIdentityLinks) &&
      (comparePhotoFingerprints(left.photoFingerprints, right.photoFingerprints)?.similarity ?? 0) <
        0.9
    )
      continue;
    const assessment = assessDuplicate(left, right);
    if (assessment.recommendation === "review") assessments.push(assessment);
  }
  return assessments
    .sort(
      (a, b) =>
        Number(b.contactsMatch) - Number(a.contactsMatch) ||
        Number(b.confirmedIdentityLinksMatch) - Number(a.confirmedIdentityLinksMatch) ||
        Number(b.photo?.similarity ?? 0) - Number(a.photo?.similarity ?? 0) ||
        b.score - a.score ||
        a.reviewKey.localeCompare(b.reviewKey),
    )
    .slice(0, limit);
}

export function duplicateAuditPayload(
  assessment: DuplicateAssessment,
  decision: DuplicateDecision,
): DuplicateAuditPayload {
  return {
    schemaVersion: 1,
    event: DUPLICATE_REVIEW_EVENT,
    reviewKey: assessment.reviewKey,
    candidateIds: [assessment.leftId, assessment.rightId],
    decision,
    score: assessment.score,
    recommendation: assessment.recommendation,
    contentFingerprintMatch: assessment.contentFingerprintMatch,
    contactsMatch: assessment.contactsMatch,
    confirmedIdentityLinksMatch: assessment.confirmedIdentityLinksMatch,
    photoSimilarity: assessment.photo?.similarity ?? null,
    photoDistance: assessment.photo?.distance ?? null,
    fields: assessment.fieldDiffs.map(({ field, similarity, weight }) => ({
      field,
      similarity,
      weight,
    })),
    autoMerged: false,
    execution: "not_executed",
  };
}

export function createInMemoryDuplicateReviewStore(): DuplicateReviewStateAdapter {
  const latest = new Map<string, DuplicateReviewState>();
  const byIdempotency = new Map<string, DuplicateReviewState>();
  return {
    async getLatest(reviewKey) {
      return latest.get(reviewKey) ?? null;
    },
    async persistDecision(state) {
      const key = `${state.reviewKey}:${state.idempotencyKey}`;
      const replay = byIdempotency.get(key);
      if (replay) return { state: replay, replayed: true };
      byIdempotency.set(key, state);
      latest.set(state.reviewKey, state);
      return { state, replayed: false };
    },
  };
}

function parseStoredState(value: unknown): DuplicateReviewState {
  if (!value || typeof value !== "object")
    throw new DuplicateReviewStorageError("INVALID_REVIEW_PAYLOAD");
  const state = value as Partial<DuplicateReviewState>;
  if (
    typeof state.reviewKey !== "string" ||
    typeof state.leftId !== "string" ||
    typeof state.rightId !== "string" ||
    (state.decision !== "merge" && state.decision !== "keep" && state.decision !== "reject") ||
    typeof state.actor !== "string" ||
    typeof state.idempotencyKey !== "string" ||
    typeof state.createdAt !== "string" ||
    !state.audit ||
    state.audit.autoMerged !== false
  )
    throw new DuplicateReviewStorageError("INVALID_REVIEW_PAYLOAD");
  return state as DuplicateReviewState;
}

type StoredReviewRow = {
  payload: unknown;
  actor: string;
  idempotency_key: string;
  created_at: string;
};

function rowState(row: StoredReviewRow): DuplicateReviewState {
  let payload: unknown = row.payload;
  if (typeof payload === "string") {
    try {
      payload = JSON.parse(payload);
    } catch (error) {
      throw new DuplicateReviewStorageError("INVALID_REVIEW_PAYLOAD", { cause: error });
    }
  }
  const state = parseStoredState(payload);
  return {
    ...state,
    actor: row.actor || state.actor,
    idempotencyKey: row.idempotency_key || state.idempotencyKey,
    createdAt: row.created_at || state.createdAt,
  };
}

/**
 * Durable adapter backed by the already existing profile_audit_events table.
 * It adds no table or migration. A transaction-scoped advisory lock makes a
 * retry with the same idempotency key safe; an unavailable DB throws instead
 * of pretending that a review was persisted.
 */
export function createProfileAuditDuplicateReviewStore(): DuplicateReviewStateAdapter {
  async function ready() {
    if (!dbAvailable()) throw new DuplicateReviewStorageError("DATABASE_UNAVAILABLE");
    try {
      await ensureSchema();
    } catch (error) {
      throw new DuplicateReviewStorageError("DATABASE_UNAVAILABLE", { cause: error });
    }
  }

  return {
    async getLatest(reviewKey) {
      await ready();
      try {
        const rows = await sql()<StoredReviewRow[]>`
          SELECT payload, actor, idempotency_key, created_at::text AS created_at
          FROM profile_audit_events
          WHERE event = ${DUPLICATE_REVIEW_EVENT}
            AND payload->>'reviewKey' = ${reviewKey}
          ORDER BY id DESC
          LIMIT 1`;
        return rows[0] ? rowState(rows[0]) : null;
      } catch (error) {
        throw new DuplicateReviewStorageError("REVIEW_READ_FAILED", { cause: error });
      }
    },
    async persistDecision(state) {
      await ready();
      try {
        return await sql().begin(async (tx) => {
          await tx`SELECT pg_advisory_xact_lock(hashtextextended(${`duplicate-review:${state.reviewKey}`}, 0))`;
          const [existing] = await tx<StoredReviewRow[]>`
            SELECT payload, actor, idempotency_key, created_at::text AS created_at
            FROM profile_audit_events
            WHERE event = ${DUPLICATE_REVIEW_EVENT}
              AND idempotency_key = ${state.idempotencyKey}
              AND payload->>'reviewKey' = ${state.reviewKey}
            ORDER BY id DESC
            LIMIT 1`;
          if (existing) return { state: rowState(existing), replayed: true };
          const [inserted] = await tx<StoredReviewRow[]>`
            INSERT INTO profile_audit_events ${tx({
              profile_id: null,
              event: DUPLICATE_REVIEW_EVENT,
              actor: state.actor.slice(0, 120),
              idempotency_key: state.idempotencyKey.slice(0, 200),
              payload: sql().json(state as never),
            })}
            RETURNING payload, actor, idempotency_key, created_at::text AS created_at`;
          if (!inserted) throw new Error("REVIEW_NOT_PERSISTED");
          return { state: rowState(inserted), replayed: false };
        });
      } catch (error) {
        if (error instanceof DuplicateReviewStorageError) throw error;
        throw new DuplicateReviewStorageError("REVIEW_WRITE_FAILED", { cause: error });
      }
    },
  };
}

export type RecordDuplicateDecisionInput = {
  left: DuplicateRecord;
  right: DuplicateRecord;
  decision: DuplicateDecision;
  actor: string;
  idempotencyKey: string;
  /** Every decision is an explicit human review; this is never inferred. */
  confirmedByHuman: boolean;
  now?: Date;
};

export type RecordDuplicateDecisionResult = {
  ok: true;
  reviewKey: string;
  decision: DuplicateDecision;
  assessment: DuplicateAssessment;
  state: DuplicateReviewState;
  replayed: boolean;
  autoMerged: false;
  execution: "not_executed";
};

/** Records a human decision only. It intentionally has no merge side effect. */
export async function recordDuplicateDecision(
  input: RecordDuplicateDecisionInput,
  store: DuplicateReviewStateAdapter,
): Promise<RecordDuplicateDecisionResult> {
  const actor = input.actor.trim();
  const idempotencyKey = input.idempotencyKey.trim();
  if (!actor) throw new Error("DUPLICATE_ACTOR_REQUIRED");
  if (!idempotencyKey) throw new Error("DUPLICATE_IDEMPOTENCY_REQUIRED");
  if (!input.confirmedByHuman) throw new Error("DUPLICATE_HUMAN_CONFIRMATION_REQUIRED");
  const assessment = assessDuplicate(input.left, input.right);
  const createdAt = (input.now ?? new Date()).toISOString();
  const state: DuplicateReviewState = {
    reviewKey: assessment.reviewKey,
    leftId: assessment.leftId,
    rightId: assessment.rightId,
    decision: input.decision,
    actor,
    idempotencyKey,
    createdAt,
    audit: duplicateAuditPayload(assessment, input.decision),
  };
  const persisted = await store.persistDecision(state);
  return {
    ok: true,
    reviewKey: assessment.reviewKey,
    decision: persisted.state.decision,
    assessment,
    state: persisted.state,
    replayed: persisted.replayed,
    autoMerged: false,
    execution: "not_executed",
  };
}
