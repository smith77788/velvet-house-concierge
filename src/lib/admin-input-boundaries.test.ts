import { describe, expect, it } from "vitest";
import { adminAnalyticsInput, ANALYTICS_INIT_DATA_MAX_LENGTH } from "./analytics.server";
import {
  adminBusyDaysInput,
  adminSetBusyDaysInput,
  CALENDAR_ADMIN_INIT_DATA_MAX_LENGTH,
} from "./calendar.server";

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
    expect(adminBusyDaysInput.safeParse({ initData: oversized, profileId: "p" }).success).toBe(
      false,
    );
    expect(adminSetBusyDaysInput.safeParse({ initData: oversized, profileId: "p" }).success).toBe(
      false,
    );
    expect(
      adminSetBusyDaysInput.safeParse({ initData: "x", profileId: "p", busy: [], free: [] })
        .success,
    ).toBe(true);
  });
});
