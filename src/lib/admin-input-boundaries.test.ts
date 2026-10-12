import { describe, expect, it } from "vitest";
import { adminAnalyticsInput, ANALYTICS_INIT_DATA_MAX_LENGTH } from "./analytics.server";
import {
  adminBusyDaysInput,
  adminSetBusyDaysInput,
  CALENDAR_ADMIN_INIT_DATA_MAX_LENGTH,
} from "./calendar.server";
import {
  adminListingAuthInput,
  LISTINGS_ADMIN_INIT_DATA_MAX_LENGTH,
} from "./listings-admin.server";

const profileId = "00000000-0000-4000-8000-000000000001";

describe("admin server-function input boundaries", () => {
  it("caps analytics initData before validation reaches the handler", () => {
    expect(
      adminAnalyticsInput.safeParse({
        initData: "x".repeat(ANALYTICS_INIT_DATA_MAX_LENGTH),
        days: 30,
      }).success,
    ).toBe(true);
    expect(
      adminAnalyticsInput.safeParse({
        initData: "x".repeat(ANALYTICS_INIT_DATA_MAX_LENGTH + 1),
        days: 30,
      }).success,
    ).toBe(false);
  });

  it("caps calendar admin auth for both read and write operations", () => {
    const oversized = "x".repeat(CALENDAR_ADMIN_INIT_DATA_MAX_LENGTH + 1);
    expect(adminBusyDaysInput.safeParse({ initData: oversized, profileId }).success).toBe(false);
    expect(adminSetBusyDaysInput.safeParse({ initData: oversized, profileId }).success).toBe(false);
    expect(
      adminSetBusyDaysInput.safeParse({ initData: "x", profileId, busy: [], free: [] }).success,
    ).toBe(true);
    expect(adminBusyDaysInput.safeParse({ initData: "x", profileId: "not-a-uuid" }).success).toBe(
      false,
    );
    expect(
      adminSetBusyDaysInput.safeParse({
        initData: "x",
        profileId,
        busy: ["2026-10-20"],
        free: ["2026-10-20"],
      }).success,
    ).toBe(false);
  });

  it("caps listings admin auth before any moderation handler runs", () => {
    const oversized = "x".repeat(LISTINGS_ADMIN_INIT_DATA_MAX_LENGTH + 1);
    expect(adminListingAuthInput.safeParse({ initData: oversized }).success).toBe(false);
    expect(adminListingAuthInput.safeParse({ initData: "x" }).success).toBe(true);
  });
});
