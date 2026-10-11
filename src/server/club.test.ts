import { describe, expect, it } from "vitest";
import { CLUB_PLANS, encodePayload, extendExpiry, getPlan, parsePayload, planPrice } from "./club";

const month = getPlan("month")!;

describe("club payload", () => {
  it("round-trips plan, user and price", () => {
    const p = parsePayload(encodePayload(month, 123456789, 1500));
    expect(p).toEqual({ plan: month, userId: 123456789, stars: 1500 });
  });

  it("rejects unknown plans and malformed payloads", () => {
    expect(parsePayload("club:forever:1:100")).toBeNull();
    expect(parsePayload("club:month:abc:100")).toBeNull();
    expect(parsePayload("club:month:1:0")).toBeNull();
    expect(parsePayload("inquiry")).toBeNull();
    expect(parsePayload(undefined)).toBeNull();
  });
});

describe("planPrice", () => {
  it("uses the default unless a valid override is set", () => {
    expect(planPrice(month)).toBe(month.defaultStars);
    expect(planPrice(month, { club_price_month: "990" })).toBe(990);
    expect(planPrice(month, { club_price_month: "abc" })).toBe(month.defaultStars);
    expect(planPrice(month, { club_price_month: "-5" })).toBe(month.defaultStars);
    expect(planPrice(month, { club_price_month: "1.5" })).toBe(month.defaultStars);
  });

  it("has a positive default for every plan", () => {
    for (const p of CLUB_PLANS) expect(p.defaultStars).toBeGreaterThan(0);
  });
});

describe("extendExpiry", () => {
  const now = new Date("2026-10-11T12:00:00Z");
  const day = 86_400_000;

  it("starts from now for a new or expired member", () => {
    expect(extendExpiry(null, 30, now).getTime()).toBe(now.getTime() + 30 * day);
    const expired = new Date(now.getTime() - 5 * day);
    expect(extendExpiry(expired, 30, now).getTime()).toBe(now.getTime() + 30 * day);
  });

  it("adds on top of remaining time for an active member", () => {
    const active = new Date(now.getTime() + 10 * day);
    expect(extendExpiry(active, 30, now).getTime()).toBe(active.getTime() + 30 * day);
  });
});

describe("signed closed-catalogue photo URLs", () => {
  it("accepts its own signature and rejects tampering or expiry", async () => {
    const { vi } = await import("vitest");
    vi.stubEnv("BOT_TOKEN", "123:test");
    const { signedUploadUrl, verifyUploadToken } = await import("./club");
    const now = Date.UTC(2026, 9, 11, 12, 30);
    const url = signedUploadUrl("a.webp", now);
    const token = new URL(url, "http://x").searchParams.get("t");
    expect(verifyUploadToken("a.webp", token, now)).toBe(true);
    expect(verifyUploadToken("b.webp", token, now)).toBe(false);
    expect(verifyUploadToken("a.webp", null, now)).toBe(false);
    expect(verifyUploadToken("a.webp", token, now + 3 * 3_600_000)).toBe(false);
    vi.unstubAllEnvs();
  });
});
