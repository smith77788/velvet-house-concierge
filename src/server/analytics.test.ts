import { describe, expect, it } from "vitest";
import {
  ANALYTICS_LATENCY_BUCKETS_MS,
  analyticsLatencyBucket,
  assertPrivacySafeEvent,
  EMPTY_ANALYTICS,
  EVENT_KINDS,
  summarizeCataloguePayments,
} from "./analytics";

describe("analytics contract", () => {
  it("keeps catalogue metrics unavailable until paid tables exist", () => {
    const empty = EMPTY_ANALYTICS(30);
    expect(empty.days).toBe(30);
    expect(empty.catalogue).toEqual({
      available: false,
      stars: 0,
      payments: 0,
      refunds: 0,
      refundedStars: 0,
      activeAccess: 0,
      pendingManualOrders: 0,
    });
  });

  it("reports refunds for the payment cohort without retaining identifiers", () => {
    expect(
      summarizeCataloguePayments([
        { status: "paid", stars: 900 },
        { status: "refunded", stars: 900 },
        { status: "refunded", stars: null },
        { status: "pending", stars: 1000 },
      ]),
    ).toEqual({ stars: 900, payments: 1, refunds: 2, refundedStars: 900 });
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

  it("rejects sensitive dimensions at the event writer boundary", () => {
    expect(() =>
      assertPrivacySafeEvent({
        kind: "paywall_view",
        visit: "analytics01",
        citySlug: "123456789",
        source: "web",
      }),
    ).toThrow("UNSAFE_ANALYTICS_CITY");
    expect(() =>
      assertPrivacySafeEvent({
        kind: "paywall_view",
        visit: "analytics01",
        profileId: "Jane Doe",
        source: "web",
      }),
    ).toThrow("UNSAFE_ANALYTICS_PROFILE");
  });

  it("keeps operational latency aggregation bounded and admin-safe", () => {
    expect(analyticsLatencyBucket(0)).toBe(0);
    expect(analyticsLatencyBucket(ANALYTICS_LATENCY_BUCKETS_MS.at(-1)! + 1)).toBe(
      ANALYTICS_LATENCY_BUCKETS_MS.length,
    );
    expect(EMPTY_ANALYTICS(30).health).toMatchObject({
      available: false,
      eventsAccepted: 0,
      eventsRejected: 0,
      recordFailures: 0,
      latency: { count: 0, totalMs: 0, maxMs: 0, buckets: expect.any(Array) },
      lastEventAt: null,
    });
  });
});
