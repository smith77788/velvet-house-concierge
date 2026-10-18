import { describe, expect, it } from "vitest";
import { planProfileMerge } from "./profile-merge";
import type { DBProfile } from "./db";

const profile = (patch: Partial<DBProfile> = {}): DBProfile => ({
  id: "11111111-1111-4111-8111-111111111111",
  name: "A",
  age: 25,
  city_slug: "dubai",
  languages: ["English"],
  interests: ["Dinner"],
  short_intro: "Primary intro",
  bio: "Primary bio",
  height_cm: null,
  weight_kg: null,
  bust: "",
  measurements: "",
  details: [],
  price_from: null,
  price_currency: null,
  price_unit: null,
  availability: "available",
  travel_available: true,
  featured: false,
  private: false,
  status: "published",
  source_message_id: null,
  source_chat_id: null,
  top_at: null,
  top_until: null,
  channel_message_id: null,
  canonical_fingerprint: null,
  source_kind: null,
  source_payload: null,
  source_received_at: null,
  import_idempotency_key: null,
  created_at: "2026-10-18T00:00:00.000Z",
  updated_at: "2026-10-18T00:00:00.000Z",
  locations: [
    {
      profile_id: "11111111-1111-4111-8111-111111111111",
      city_slug: "dubai",
      is_primary: true,
      sort_order: 0,
    },
  ],
  ...patch,
});

describe("profile merge plan", () => {
  it("keeps the survivor as primary and adds unique source cities and fields", () => {
    const survivor = profile();
    const source = profile({
      id: "22222222-2222-4222-8222-222222222222",
      languages: ["English", "Arabic"],
      interests: ["Dinner", "Travel"],
      short_intro: "Source intro",
      bio: "Source bio",
      locations: [
        {
          profile_id: "22222222-2222-4222-8222-222222222222",
          city_slug: "abu-dhabi",
          is_primary: true,
          sort_order: 0,
        },
      ],
    });
    expect(planProfileMerge(survivor, source)).toEqual({
      survivorLanguages: ["English", "Arabic"],
      survivorInterests: ["Dinner", "Travel"],
      survivorShortIntro: "Primary intro",
      survivorBio: "Primary bio",
      survivorLocations: [
        { citySlug: "dubai", primary: true, order: 0 },
        { citySlug: "abu-dhabi", primary: false, order: 1 },
      ],
    });
  });

  it("uses source copy when the survivor field is empty", () => {
    const survivor = profile({ short_intro: "", bio: "  " });
    const source = profile({ short_intro: "Source intro", bio: "Source bio" });
    const plan = planProfileMerge(survivor, source);
    expect(plan.survivorShortIntro).toBe("Source intro");
    expect(plan.survivorBio).toBe("Source bio");
  });
});
