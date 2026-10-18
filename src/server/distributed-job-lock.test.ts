import { describe, expect, it } from "vitest";
import { normalizeJobKey } from "./distributed-job-lock";

describe("normalizeJobKey", () => {
  it("trims and accepts stable scheduler keys", () => {
    expect(normalizeJobKey("  job:privacy-sweep ")).toBe("job:privacy-sweep");
    expect(normalizeJobKey("job_123-v2")).toBe("job_123-v2");
  });

  it("rejects empty, oversized, and unsafe keys", () => {
    expect(normalizeJobKey(" ")).toBeNull();
    expect(normalizeJobKey("job with spaces")).toBeNull();
    expect(normalizeJobKey("job/with/slash")).toBeNull();
    expect(normalizeJobKey("x".repeat(121))).toBeNull();
  });
});
