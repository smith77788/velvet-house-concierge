import { describe, expect, it } from "vitest";
import {
  DUPLICATE_REVIEW_THRESHOLD,
  assessDuplicate,
  comparePhotoFingerprints,
  createInMemoryDuplicateReviewStore,
  duplicateContentFingerprint,
  duplicateReviewKey,
  hammingDistanceHex,
  normalizeDuplicateContacts,
  normalizeDuplicateIdentityLinks,
  normalizeDuplicateList,
  normalizeDuplicateText,
  recordDuplicateDecision,
  reviewableDuplicatePairs,
  type DuplicateRecord,
} from "./duplicate-intelligence";

const base = {
  id: "profile-a",
  name: "  ÁLИСА   Moon ",
  age: 25,
  city: ["Dubai", "Abu Dhabi"],
  languages: ["English", "Русский"],
  interests: ["travel", "art"],
  shortIntro: "Warm, discreet and available this week.",
  bio: "Private concierge profile with a clear, verified presentation.",
  photoFingerprints: ["0000000000000000"],
};

describe("duplicate intelligence normalization and fingerprints", () => {
  it("normalizes Unicode, punctuation, case and repeated list values", () => {
    expect(normalizeDuplicateText("  Élan — ДУБАЙ\n")).toBe("elan дубаи");
    expect(normalizeDuplicateList(["English", " english ", "Русский"])).toEqual([
      "english",
      "русскии",
    ]);
  });

  it("produces the same content fingerprint when presentation changes", () => {
    const equivalent = {
      ...base,
      id: "profile-b",
      name: base.name,
      city: ["abu   dhabi", "DUBAI"],
      languages: ["русский", "ENGLISH", "english"],
      interests: ["art", "travel"],
      shortIntro: "Warm, discreet and available this week.",
    };
    expect(duplicateContentFingerprint(base)).toBe(duplicateContentFingerprint(equivalent));
  });

  it("normalizes contact values for exact identity checks", () => {
    expect(
      normalizeDuplicateContacts([" @Model_Name ", "+971 50 123 4567", "@model_name"]),
    ).toEqual(["971 50 123 4567", "model name"]);
  });

  it("normalizes opaque confirmed identity links without exposing their values", () => {
    expect(normalizeDuplicateIdentityLinks([" TG:42 ", "tg:42", "TG:99"])).toEqual([
      "tg 42",
      "tg 99",
    ]);
  });

  it("does not include IDs or photos in the content fingerprint", () => {
    expect(duplicateContentFingerprint(base)).toBe(
      duplicateContentFingerprint({ ...base, id: "another", photoFingerprints: ["f"] }),
    );
  });

  it("rejects malformed and incompatible photo fingerprints instead of guessing", () => {
    expect(hammingDistanceHex("not-a-hash", "0000")).toBeNull();
    expect(hammingDistanceHex("0000", "00000000")).toBeNull();
    expect(comparePhotoFingerprints(["bad"], ["0000000000000000"])).toBeNull();
  });

  it("finds the closest valid photo pair and reports a bounded similarity", () => {
    const match = comparePhotoFingerprints(
      ["0000000000000000", "ffffffffffffffff"],
      ["0000000000000001", "1234567890abcdef"],
    );
    expect(match).toMatchObject({ distance: 1, bits: 64 });
    expect(match?.similarity).toBeCloseTo(63 / 64);
  });
});

describe("duplicate assessment", () => {
  it("does not flag matching text alone as a duplicate", () => {
    const assessment = assessDuplicate(
      { ...base, id: "profile-a", photoFingerprints: [] },
      { ...base, id: "profile-b", photoFingerprints: [] },
    );
    expect(assessment.contentFingerprintMatch).toBe(true);
    expect(assessment.contactsMatch).toBe(false);
    expect(assessment.recommendation).toBe("no_match");
    expect(assessment.reasons).toEqual([]);
  });

  it("does not flag the same city, languages, and description without identity evidence", () => {
    const assessment = assessDuplicate(
      {
        id: "profile-a",
        name: "Alice",
        city: ["Dubai"],
        languages: ["English", "Russian"],
        shortIntro: "Discreet and available this week.",
        bio: "A polished private concierge profile.",
      },
      {
        id: "profile-b",
        name: "Zoe",
        city: ["Dubai"],
        languages: ["English", "Russian"],
        shortIntro: "Discreet and available this week.",
        bio: "A polished private concierge profile.",
      },
    );

    expect(assessment.recommendation).toBe("no_match");
    expect(assessment.contactsMatch).toBe(false);
    expect(assessment.confirmedIdentityLinksMatch).toBe(false);
    expect(assessment.photo).toBeNull();
  });

  it("flags an exact contact match even when profile text differs", () => {
    const assessment = assessDuplicate(
      { id: "profile-a", name: "One", contacts: ["@same_model"] },
      { id: "profile-b", name: "Two", contacts: ["same_model"] },
    );
    expect(assessment.contactsMatch).toBe(true);
    expect(assessment.recommendation).toBe("review");
    expect(assessment.reasons).toContain("matching model contact");
  });

  it("flags a confirmed identity link as duplicate evidence", () => {
    const assessment = assessDuplicate(
      { id: "profile-a", name: "One", confirmedIdentityLinks: ["tg:42"] },
      { id: "profile-b", name: "Two", confirmedIdentityLinks: ["TG 42"] },
    );

    expect(assessment.confirmedIdentityLinksMatch).toBe(true);
    expect(assessment.recommendation).toBe("review");
    expect(assessment.reasons).toContain("matching confirmed identity link");
  });

  it("creates a bounded deterministic review queue without mutating records", () => {
    const records = [
      { ...base, id: "profile-c" },
      { ...base, id: "profile-b", photoFingerprints: ["0000000000000001"] },
      { ...base, id: "profile-a" },
      { id: "unrelated", name: "Zoe", age: 39, city: "Moscow" },
    ];
    const first = reviewableDuplicatePairs(records, 2);
    const second = reviewableDuplicatePairs([...records].reverse(), 2);

    expect(first).toHaveLength(2);
    expect(first.map((item) => item.reviewKey)).toEqual(second.map((item) => item.reviewKey));
    expect(first.every((item) => item.recommendation === "review")).toBe(true);
    expect(records).toHaveLength(4);
  });

  it("returns explainable field diffs and a review recommendation for equivalent content", () => {
    const assessment = assessDuplicate(base, {
      ...base,
      id: "profile-b",
      city: "Dubai",
      photoFingerprints: ["0000000000000001"],
    });
    expect(assessment.reviewKey).toBe(duplicateReviewKey("profile-a", "profile-b"));
    expect(assessment.contentFingerprintMatch).toBe(false);
    expect(assessment.recommendation).toBe("review");
    expect(assessment.score).toBeGreaterThanOrEqual(DUPLICATE_REVIEW_THRESHOLD);
    expect(assessment.fieldDiffs.map((item) => item.field)).toEqual([
      "name",
      "age",
      "city",
      "languages",
      "interests",
      "short_intro",
      "bio",
      "photos",
    ]);
    expect(
      assessment.fieldDiffs.every((item) => item.similarity >= 0 && item.similarity <= 1),
    ).toBe(true);
  });

  it("raises a review for an identical photo even when text evidence is weak", () => {
    const assessment = assessDuplicate(
      { id: "a", name: "One", photoFingerprints: ["0000000000000000"] },
      { id: "b", name: "Completely different", photoFingerprints: ["0000000000000000"] },
    );
    expect(assessment.photo?.similarity).toBe(1);
    expect(assessment.recommendation).toBe("review");
    expect(assessment.reasons).toContain("near-identical photo (0/64 bits)");
  });

  it("fails closed for sparse unrelated records", () => {
    const assessment = assessDuplicate(
      { id: "a", name: "Alice", age: 24, city: "Dubai" },
      { id: "b", name: "Zoe", age: 39, city: "Moscow" },
    );
    expect(assessment.recommendation).toBe("no_match");
    expect(assessment.score).toBeLessThan(DUPLICATE_REVIEW_THRESHOLD);
    expect(assessment.photo).toBeNull();
  });

  it("rejects self-comparison and gives a stable order-independent review key", () => {
    expect(() => duplicateReviewKey("same", "same")).toThrow("DUPLICATE_PAIR_INVALID");
    expect(duplicateReviewKey("z", "a")).toBe(duplicateReviewKey("a", "z"));
  });
});

describe("human review state and idempotency", () => {
  it("records merge intent without ever executing a merge", async () => {
    const store = createInMemoryDuplicateReviewStore();
    const result = await recordDuplicateDecision(
      {
        left: base,
        right: { ...base, id: "profile-b" },
        decision: "merge",
        actor: "manager-7",
        idempotencyKey: "review-1",
        confirmedByHuman: true,
        now: new Date("2026-10-15T10:00:00.000Z"),
      },
      store,
    );
    expect(result.ok).toBe(true);
    expect(result.autoMerged).toBe(false);
    expect(result.execution).toBe("not_executed");
    expect(result.state.audit.autoMerged).toBe(false);
    expect(result.state.audit.decision).toBe("merge");
  });

  it("replays the same idempotency key without changing the original decision", async () => {
    const store = createInMemoryDuplicateReviewStore();
    const input = {
      left: base,
      right: { ...base, id: "profile-b" },
      decision: "keep" as const,
      actor: "manager-7",
      idempotencyKey: "same-key",
      confirmedByHuman: true,
      now: new Date("2026-10-15T10:00:00.000Z"),
    };
    const first = await recordDuplicateDecision(input, store);
    const replay = await recordDuplicateDecision(
      { ...input, decision: "reject", actor: "different-manager" },
      store,
    );
    expect(first.replayed).toBe(false);
    expect(replay.replayed).toBe(true);
    expect(replay.decision).toBe("keep");
    expect(replay.state.createdAt).toBe(first.state.createdAt);
  });

  it("allows a new explicit idempotency key to record a later decision", async () => {
    const store = createInMemoryDuplicateReviewStore();
    const first = await recordDuplicateDecision(
      {
        left: base,
        right: { ...base, id: "profile-b" },
        decision: "keep",
        actor: "manager-7",
        idempotencyKey: "first",
        confirmedByHuman: true,
      },
      store,
    );
    const second = await recordDuplicateDecision(
      {
        left: base,
        right: { ...base, id: "profile-b" },
        decision: "reject",
        actor: "manager-8",
        idempotencyKey: "second",
        confirmedByHuman: true,
      },
      store,
    );
    expect(first.replayed).toBe(false);
    expect(second.replayed).toBe(false);
    expect((await store.getLatest(first.reviewKey))?.decision).toBe("reject");
  });

  it("requires explicit human confirmation and a non-empty audit identity", async () => {
    const store = createInMemoryDuplicateReviewStore();
    const common = {
      left: base,
      right: { ...base, id: "profile-b" },
      decision: "merge" as const,
      actor: "manager-7",
      idempotencyKey: "review-1",
    };
    await expect(
      recordDuplicateDecision({ ...common, confirmedByHuman: false }, store),
    ).rejects.toThrow("DUPLICATE_HUMAN_CONFIRMATION_REQUIRED");
    await expect(
      recordDuplicateDecision({ ...common, actor: "", confirmedByHuman: true }, store),
    ).rejects.toThrow("DUPLICATE_ACTOR_REQUIRED");
    await expect(
      recordDuplicateDecision({ ...common, idempotencyKey: "", confirmedByHuman: true }, store),
    ).rejects.toThrow("DUPLICATE_IDEMPOTENCY_REQUIRED");
  });
});

describe("duplicate review queue at catalogue scale", () => {
  const rand = (seed: number) => () => {
    seed = (seed * 1103515245 + 12345) % 2 ** 31;
    return seed / 2 ** 31;
  };
  const hex = (r: () => number, n = 16) =>
    Array.from({ length: n }, () => Math.floor(r() * 16).toString(16)).join("");
  const flip = (h: string, digits: number) =>
    h
      .split("")
      .map((c, i) => (i < digits ? ((parseInt(c, 16) ^ 1) & 15).toString(16) : c))
      .join("");

  function bruteForce(records: DuplicateRecord[]) {
    const ordered = [...records].sort((a, b) => a.id.localeCompare(b.id));
    const keys: string[] = [];
    for (let i = 0; i < ordered.length; i += 1)
      for (let j = i + 1; j < ordered.length; j += 1) {
        const a = assessDuplicate(ordered[i], ordered[j]);
        if (a.recommendation === "review") keys.push(a.reviewKey);
      }
    return keys.sort();
  }

  it("finds exactly the pairs a full comparison finds", () => {
    const r = rand(7);
    const base = Array.from({ length: 20 }, () => hex(r));
    const records: DuplicateRecord[] = Array.from({ length: 120 }, (_, i) => ({
      id: `p${String(i).padStart(3, "0")}`,
      name: `Name ${i}`,
      contacts: r() < 0.1 ? [`+7900${Math.floor(r() * 5)}`] : [],
      confirmedIdentityLinks: r() < 0.05 ? [`tg:${Math.floor(r() * 3)}`] : [],
      // Near copies (0–3 digits flipped) of a few shared photos, plus noise.
      photoFingerprints: [
        r() < 0.4 ? flip(base[Math.floor(r() * base.length)], Math.floor(r() * 4)) : hex(r),
      ],
    }));
    const fast = reviewableDuplicatePairs(records, 10_000)
      .map((a) => a.reviewKey)
      .sort();
    expect(fast.length).toBeGreaterThan(0);
    expect(fast).toEqual(bruteForce(records));
  });

  it("scans 2000 profiles with long bios in well under a second", () => {
    const r = rand(11);
    const records: DuplicateRecord[] = Array.from({ length: 2000 }, (_, i) => ({
      id: `q${i}`,
      name: `Модель ${i}`,
      bio: "Текст анкеты. ".repeat(40),
      photoFingerprints: [hex(r)],
    }));
    const started = Date.now();
    reviewableDuplicatePairs(records, 100);
    expect(Date.now() - started).toBeLessThan(1_000);
  });
});
