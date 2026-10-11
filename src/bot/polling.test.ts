import { describe, expect, it } from "vitest";
import { isConflict, pollingRetryDelay } from "./polling";

describe("pollingRetryDelay", () => {
  it("gives up on a rejected token", () => {
    expect(pollingRetryDelay({ error_code: 401 }, 0)).toBeNull();
  });

  it("retries a conflict with growing, capped delays", () => {
    const conflict = { error_code: 409 };
    expect(isConflict(conflict)).toBe(true);
    expect(pollingRetryDelay(conflict, 0)).toBe(3_000);
    expect(pollingRetryDelay(conflict, 1)).toBe(6_000);
    expect(pollingRetryDelay(conflict, 10)).toBe(60_000);
  });

  it("retries network failures too", () => {
    expect(pollingRetryDelay(new Error("ECONNRESET"), 0)).toBe(3_000);
    expect(isConflict(new Error("x"))).toBe(false);
  });
});
