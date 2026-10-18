import { describe, expect, it } from "vitest";
import {
  buildSmartAvailabilityGraph,
  safeSmartAvailabilityFallback,
  smartAvailabilityQueryKey,
  type SmartAvailabilityProfile,
  type SmartAvailabilityQuery,
} from "./smart-availability";

const NOW = "2026-10-15T12:00:00.000Z";

function snapshot(
  windows: Array<{
    citySlug: string;
    status: "available" | "limited" | "unavailable";
    from: string;
    to?: string | null;
  }>,
  checkedAt = "2026-10-15T11:55:00.000Z",
  busyDays: string[] = [],
) {
  return {
    checkedAt,
    busyDays,
    contract: {
      version: 1 as const,
      defaultStatus: "unavailable" as const,
      travelAvailable: true,
      windows: windows.map((window) => ({ ...window, to: window.to ?? null })),
    },
  };
}

function profile(patch: Partial<SmartAvailabilityProfile> = {}): SmartAvailabilityProfile {
  return {
    id: "profile-1",
    status: "published",
    citySlug: "dubai",
    locations: [{ citySlug: "dubai" }],
    travelAvailable: false,
    snapshot: snapshot([
      { citySlug: "dubai", status: "available", from: "2026-10-15", to: "2026-10-20" },
    ]),
    ...patch,
  };
}

describe("smart availability graph", () => {
  it("confirms only an explicit fresh city/date window", () => {
    const result = buildSmartAvailabilityGraph({
      now: NOW,
      query: { legs: [{ citySlug: "dubai", date: "2026-10-16" }] },
      profiles: [profile()],
    });

    expect(result.status).toBe("confirmed");
    expect(result.candidates).toMatchObject([
      {
        profileId: "profile-1",
        state: "confirmed",
        explanation: {
          key: "availability.confirmed",
          reasons: ["confirmed_city_date"],
        },
      },
    ]);
  });

  it("never treats a legacy default available status as date confirmation", () => {
    const result = buildSmartAvailabilityGraph({
      now: NOW,
      query: { legs: [{ citySlug: "dubai", date: "2026-10-16" }] },
      profiles: [
        profile({
          availability: "available",
          snapshot: snapshot([]),
        }),
      ],
    });

    expect(result.status).toBe("needs_confirmation");
    expect(result.candidates[0]).toMatchObject({
      state: "needs_confirmation",
      explanation: {
        key: "availability.concierge_confirmation",
        reasons: ["availability_not_checked"],
      },
    });
  });

  it("excludes stale, closed, unpublished and busy profiles", () => {
    const query = { legs: [{ citySlug: "dubai", date: "2026-10-16" }] };
    const result = buildSmartAvailabilityGraph({
      now: NOW,
      query,
      profiles: [
        profile({ id: "closed", closed: true }),
        profile({ id: "draft", status: "draft" }),
        profile({ id: "stale", snapshot: snapshot([], "2026-10-14T11:55:00.000Z") }),
        profile({
          id: "busy",
          snapshot: snapshot(profile({ id: "x" }).snapshot!.contract.windows, NOW, ["2026-10-16"]),
        }),
      ],
    });

    expect(result.candidates).toEqual([]);
    expect(result.excluded).toEqual([
      { profileId: "busy", legIndexes: [0], reason: "busy_on_date" },
      { profileId: "closed", legIndexes: [0], reason: "closed_profile" },
      { profileId: "draft", legIndexes: [0], reason: "not_published" },
      { profileId: "stale", legIndexes: [0], reason: "stale_availability" },
    ]);
    expect(result.fallback).toEqual({ kind: "concierge", reason: "no_current_match" });
  });

  it("builds a travel edge and asks the concierge instead of promising a route", () => {
    const query: SmartAvailabilityQuery = {
      legs: [
        {
          citySlug: "dubai",
          date: "2026-10-20",
          startAt: "2026-10-20T10:00:00+04:00",
          endAt: "2026-10-20T13:00:00+04:00",
        },
        {
          citySlug: "abu-dhabi",
          date: "2026-10-20",
          startAt: "2026-10-20T16:00:00+04:00",
          endAt: "2026-10-20T19:00:00+04:00",
        },
      ],
    };
    const result = buildSmartAvailabilityGraph({
      now: NOW,
      query,
      profiles: [
        profile({
          travelAvailable: true,
          locations: [{ citySlug: "dubai" }, { citySlug: "abu-dhabi" }],
          snapshot: snapshot([
            { citySlug: "dubai", status: "available", from: "2026-10-20" },
            { citySlug: "abu-dhabi", status: "available", from: "2026-10-20" },
          ]),
        }),
      ],
    });

    expect(result.status).toBe("needs_confirmation");
    expect(result.graph.edges).toEqual([
      {
        fromLegIndex: 0,
        toLegIndex: 1,
        kind: "travel_required",
        state: "needs_confirmation",
      },
    ]);
    expect(result.candidates[0]).toMatchObject({
      state: "needs_confirmation",
      explanation: { reasons: ["confirmed_city_date", "travel_requires_confirmation"] },
    });
  });

  it("fails closed on a transfer conflict and malformed query", () => {
    const conflict = buildSmartAvailabilityGraph({
      now: NOW,
      query: {
        transferBufferMinutes: 90,
        legs: [
          {
            citySlug: "dubai",
            date: "2026-10-20",
            startAt: "2026-10-20T10:00:00+04:00",
            endAt: "2026-10-20T13:00:00+04:00",
          },
          {
            citySlug: "abu-dhabi",
            date: "2026-10-20",
            startAt: "2026-10-20T13:30:00+04:00",
            endAt: "2026-10-20T15:00:00+04:00",
          },
        ],
      },
      profiles: [profile()],
    });
    const malformed = buildSmartAvailabilityGraph({
      query: { legs: [{ citySlug: "unknown", date: "not-a-date" }] },
      profiles: [profile()],
    });

    expect(conflict.status).toBe("invalid");
    expect(conflict.fallback).toEqual({ kind: "concierge", reason: "invalid_query" });
    expect(malformed.status).toBe("invalid");
    expect(malformed.candidates).toEqual([]);
  });

  it("keeps explanation and query keys deterministic", () => {
    const query = {
      legs: [{ citySlug: "DUBAI", date: "2026-10-16" }],
      transferBufferMinutes: 120,
    };
    const result = buildSmartAvailabilityGraph({ now: NOW, query, profiles: [profile()] });
    const retry = buildSmartAvailabilityGraph({
      now: "2026-10-15T12:05:00.000Z",
      query,
      profiles: [profile()],
    });

    expect(result.queryKey).toBe(retry.queryKey);
    expect(result.queryKey).toBe(smartAvailabilityQueryKey(query));
    expect(result.graph).toEqual(retry.graph);
    expect(result.candidates[0]?.explanation).toEqual(retry.candidates[0]?.explanation);
  });

  it("returns a safe concierge fallback when the source is unavailable", () => {
    const query = { legs: [{ citySlug: "dubai", date: "2026-10-16" }] };
    const result = safeSmartAvailabilityFallback(query);

    expect(result.status).toBe("needs_confirmation");
    expect(result.candidates).toEqual([]);
    expect(result.fallback).toEqual({ kind: "concierge", reason: "no_current_match" });
  });
});
