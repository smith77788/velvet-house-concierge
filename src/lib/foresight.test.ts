import { describe, expect, it } from "vitest";
import { habitFor } from "./foresight";

// 2026-10-22 is a Thursday: tomorrow is Friday.
const today = "2026-10-22";
const fri = (day: string, profileId: string | null = "d", duration: string | null = "3 часа") => ({
  day,
  profileId,
  duration,
});

describe("evening ready the day before", () => {
  it("offers the Friday habit on Thursday with the usual model and length", () => {
    expect(
      habitFor([fri("2026-10-16"), fri("2026-10-09", "a", "2 часа"), fri("2026-10-02")], today),
    ).toEqual({ day: "2026-10-23", weekday: 4, profileId: "d", duration: "3h" });
  });

  it("needs two evenings on that weekday, a recent one, and no request already made", () => {
    expect(habitFor([fri("2026-10-16")], today)).toBeNull();
    expect(habitFor([fri("2026-08-07"), fri("2026-07-31")], today)).toBeNull();
    expect(habitFor([fri("2026-10-16"), fri("2026-10-09"), fri("2026-10-23")], today)).toBeNull();
    // A Saturday habit is not offered on Thursday.
    expect(habitFor([fri("2026-10-17"), fri("2026-10-10")], today)).toBeNull();
  });
});
