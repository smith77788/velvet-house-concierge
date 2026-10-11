import { describe, expect, it } from "vitest";
import { EMPTY_ANALYTICS, EVENT_KINDS } from "./analytics";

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

  it("exposes the privacy-safe paid funnel contract", () => {
    expect(EVENT_KINDS).toEqual([
      "profile_view",
      "price_click",
      "book_open",
      "share",
      "favorite",
      "paywall_view",
      "access_request",
      "payment_started",
      "payment_approved",
      "catalogue_view",
    ]);
    expect(EMPTY_ANALYTICS(7).funnel).toEqual({
      paywall_view: 0,
      access_request: 0,
      payment_started: 0,
      payment_approved: 0,
      catalogue_view: 0,
    });
  });
});
