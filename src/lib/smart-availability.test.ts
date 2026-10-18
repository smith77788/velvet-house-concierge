import { describe, expect, it } from "vitest";
import { buildSmartAvailabilityGraph } from "./smart-availability";
import type { ProfileRow } from "./profiles";

const profile = (id: string, citySlug: string, patch: Partial<ProfileRow> = {}): ProfileRow => ({
  id,
  name: id,
  age: 25,
  citySlug,
  locations: [{ citySlug, primary: true, order: 0 }],
  languages: ["English"],
  interests: [],
  shortIntro: "",
  bio: "",
  heightCm: null,
  availability: "available",
  travelAvailable: false,
  featured: false,
  top: false,
  heroImageUrl: null,
  gallery: [],
  trustStatus: "unverified",
  trustRole: null,
  ...patch,
});

describe("smart availability graph", () => {
  it("separates direct, travel and busy candidates per route leg", () => {
    const profiles = [
      profile("dubai", "dubai"),
      profile("traveller", "abu-dhabi", { travelAvailable: true }),
      profile("booked", "dubai"),
    ];
    const busy = new Map([["dubai:2026-10-20", new Set(["booked"])]]);
    const graph = buildSmartAvailabilityGraph(
      profiles,
      [{ city: "Dubai", date: "2026-10-20" }],
      busy,
    );
    expect(graph.legs[0]).toMatchObject({
      direct: 1,
      travel: 1,
      busy: 1,
      total: 2,
      calendarKnown: true,
    });
  });

  it("keeps a catalogue signal when the calendar lookup is unavailable", () => {
    const graph = buildSmartAvailabilityGraph(
      [profile("one", "dubai")],
      [{ city: "dubai", date: "2026-10-20" }],
    );
    expect(graph.legs[0]).toMatchObject({ direct: 1, busy: 0, calendarKnown: false });
  });

  it("never counts drafts or unavailable profiles", () => {
    const graph = buildSmartAvailabilityGraph(
      [
        profile("draft", "dubai", { status: "draft" }),
        profile("away", "dubai", { availability: "unavailable" }),
      ],
      [{ city: "dubai", date: "2026-10-20" }],
    );
    expect(graph.legs[0]?.total).toBe(0);
  });
});
