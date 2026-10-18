import { describe, expect, it, vi } from "vitest";
import {
  MEMORY_CONSENT_VERSION,
  addConciergeMemoryItem,
  getConciergeMemory,
  memoryExpiry,
  normalizeMemoryValue,
  optInConciergeMemory,
  type ConciergeMemoryValue,
} from "./concierge-memory";

const now = new Date("2026-10-15T10:00:00.000Z");

describe("privacy-first concierge memory contract", () => {
  it("accepts only allow-listed structured values", () => {
    expect(normalizeMemoryValue("city", { kind: "city", citySlug: "dubai" })).toEqual({
      kind: "city",
      citySlug: "dubai",
    });
    expect(normalizeMemoryValue("language", { kind: "language", language: "Английский" })).toEqual({
      kind: "language",
      language: "Английский",
    });
    expect(
      normalizeMemoryValue("date_window", {
        kind: "date_window",
        from: "2026-10-15",
        to: "2026-10-20",
      }),
    ).toEqual({ kind: "date_window", from: "2026-10-15", to: "2026-10-20" });
    expect(normalizeMemoryValue("locale", { kind: "locale", locale: "ar" })).toEqual({
      kind: "locale",
      locale: "ar",
    });
  });

  it("rejects free-form secrets, unknown keys, unknown cities and oversized date windows", () => {
    expect(
      normalizeMemoryValue("city", {
        kind: "city",
        citySlug: "dubai",
        note: "telegram token=secret",
      }),
    ).toBeNull();
    expect(normalizeMemoryValue("city", { kind: "city", citySlug: "unknown-city" })).toBeNull();
    expect(
      normalizeMemoryValue("language", { kind: "language", language: "Portuguese" }),
    ).toBeNull();
    expect(
      normalizeMemoryValue("date_window", {
        kind: "date_window",
        from: "2026-01-01",
        to: "2026-03-01",
      }),
    ).toBeNull();
    expect(
      normalizeMemoryValue("locale", { kind: "locale", locale: "en", secret: "x" }),
    ).toBeNull();
  });

  it("calculates a deterministic retention expiry", () => {
    expect(memoryExpiry(now, 7)).toBe("2026-10-22T10:00:00.000Z");
    expect(memoryExpiry(now, 30)).toBe("2026-11-14T10:00:00.000Z");
  });

  it("returns a truthful no-database fallback and never keeps an in-memory write", async () => {
    vi.stubEnv("DATABASE_URL", "");
    const snapshot = await getConciergeMemory(42, now);
    expect(snapshot).toEqual({ available: false, consent: null, items: [] });

    const optIn = await optInConciergeMemory(42, 30, now);
    expect(optIn).toEqual({ ok: false, reason: "UNAVAILABLE" });
    const write = await addConciergeMemoryItem(
      42,
      "city",
      { kind: "city", citySlug: "dubai" } satisfies ConciergeMemoryValue,
      now,
    );
    expect(write).toEqual({ ok: false, reason: "UNAVAILABLE" });
    vi.unstubAllEnvs();
  });

  it("keeps the consent contract version explicit", () => {
    expect(MEMORY_CONSENT_VERSION).toBe("concierge-memory.v1");
  });
});
