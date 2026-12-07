import { describe, expect, it } from "vitest";
import { canViewCalendarForProfile } from "./calendar";

const open = { status: "published", private: false, city_slug: "moscow" };
const closed = { status: "published", private: true, city_slug: "moscow" };

describe("profile calendar access", () => {
  it("keeps public published calendars public", () => {
    expect(canViewCalendarForProfile(open, undefined)).toBe(true);
  });

  it("fails closed for stale or future-dated profile rows", () => {
    const now = Date.parse("2026-10-12T12:00:00Z");
    expect(
      canViewCalendarForProfile(
        { ...open, updated_at: new Date(now - 31 * 86_400_000).toISOString() },
        undefined,
      ),
    ).toBe(false);
    expect(
      canViewCalendarForProfile(
        { ...open, updated_at: new Date(now + 60_000).toISOString() },
        undefined,
      ),
    ).toBe(false);
  });

  it("hides drafts and closed calendars from anonymous users", () => {
    expect(canViewCalendarForProfile({ ...open, status: "draft" }, undefined)).toBe(false);
    expect(canViewCalendarForProfile(closed, undefined)).toBe(false);
  });

  it("matches a member grant to the closed profile city", () => {
    const viewer = { userId: 42 };
    expect(canViewCalendarForProfile(closed, viewer, [])).toBe(false);
    expect(canViewCalendarForProfile(closed, viewer, [{ scope: "dubai", expiresAt: "" }])).toBe(
      false,
    );
    expect(canViewCalendarForProfile(closed, viewer, [{ scope: "moscow", expiresAt: "" }])).toBe(
      true,
    );
    expect(canViewCalendarForProfile(closed, { userId: 1, admin: true })).toBe(true);
  });

  it("accepts access for any assigned profile city", () => {
    const multiCity = { ...closed, city_slugs: ["dubai", "abu-dhabi"] };
    expect(
      canViewCalendarForProfile(multiCity, { userId: 42 }, [{ scope: "abu-dhabi", expiresAt: "" }]),
    ).toBe(true);
  });
});
