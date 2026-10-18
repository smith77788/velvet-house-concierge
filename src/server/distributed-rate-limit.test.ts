import { describe, expect, it } from "vitest";
import { rateLimitBucketStart, rateLimitStorageKey } from "./distributed-rate-limit";

describe("distributed rate-limit primitives", () => {
  it("puts timestamps in deterministic fixed windows", () => {
    expect(rateLimitBucketStart(12_345, 10_000)).toBe(10_000);
    expect(rateLimitBucketStart(20_000, 10_000)).toBe(20_000);
  });

  it("hashes namespace and key without leaking the source value", () => {
    const a = rateLimitStorageKey("submission", "ip:203.0.113.8");
    const b = rateLimitStorageKey("submission", "ip:203.0.113.9");
    expect(a).toMatch(/^[a-f0-9]{64}$/);
    expect(a).not.toContain("203.0.113.8");
    expect(a).not.toBe(b);
  });
});
