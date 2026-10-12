import { describe, expect, it } from "vitest";
import { canonicalProfileFingerprint, profileImportIdempotencyKey } from "./db";

const base = {
  name: "  Алина  ",
  age: 24,
  city_slug: "Moscow",
  languages: ["English", "русский"],
  interests: ["Art", "Travel"],
  short_intro: "  Тихий вечер  ",
  bio: "Любит культурные события",
  height_cm: 175,
};

describe("profile provenance contracts", () => {
  it("creates the same duplicate fingerprint despite presentation differences", () => {
    expect(canonicalProfileFingerprint(base)).toBe(
      canonicalProfileFingerprint({
        ...base,
        name: "Алина",
        city_slug: " moscow ",
        languages: ["русский", "english", "English"],
        interests: ["Travel", "Art"],
        short_intro: "Тихий   вечер",
      }),
    );
  });

  it("changes when identity-bearing fields change", () => {
    expect(canonicalProfileFingerprint(base)).not.toBe(
      canonicalProfileFingerprint({ ...base, age: 25 }),
    );
  });

  it("derives a stable Telegram replay key and respects an explicit key", () => {
    expect(profileImportIdempotencyKey({ source_chat_id: -100, source_message_id: 42 })).toBe(
      "telegram:-100:42",
    );
    expect(
      profileImportIdempotencyKey({
        source_chat_id: -100,
        source_message_id: 42,
        idempotencyKey: " import:42 ",
      }),
    ).toBe("import:42");
  });
});
