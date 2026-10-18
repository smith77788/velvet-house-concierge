import { describe, expect, it } from "vitest";
import { CONTINUITY_PASS_TTL_MS } from "./product-controls";

describe("product control contracts", () => {
  it("keeps continuity passes short-lived by contract", () => {
    expect(CONTINUITY_PASS_TTL_MS).toBe(10 * 60 * 1000);
  });
});
