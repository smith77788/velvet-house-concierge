import { describe, expect, it } from "vitest";
import { EMPTY_ANALYTICS } from "./analytics";

describe("analytics contract", () => {
  it("keeps catalogue metrics unavailable until paid tables exist", () => {
    const empty = EMPTY_ANALYTICS(30);
    expect(empty.days).toBe(30);
    expect(empty.catalogue).toEqual({
      available: false,
      stars: 0,
      payments: 0,
      activeAccess: 0,
      pendingManualOrders: 0,
    });
  });
});
