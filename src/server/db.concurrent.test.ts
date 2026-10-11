import { afterAll, beforeAll, describe, expect, it } from "vitest";

// Run against a throwaway Postgres only when TEST_DATABASE_URL is configured.
// The normal test suite stays self-contained for local development and CI.
const url = process.env.TEST_DATABASE_URL;

describe.skipIf(!url)("photo ordering concurrency", () => {
  let db: typeof import("./db");
  let profileId: string;

  beforeAll(async () => {
    process.env.DATABASE_URL = url;
    db = await import("./db");
    await db.ensureSchema();
    profileId = await db.insertProfile({
      name: "Concurrency test",
      age: 18,
      city_slug: "test",
      languages: [],
      interests: [],
      short_intro: "",
      bio: "",
      height_cm: null,
      availability: "available",
      travel_available: true,
      featured: false,
      status: "draft",
    });
  });

  afterAll(async () => {
    if (profileId) await db.deleteProfile(profileId);
    await db.closeDb();
  });

  it("assigns unique consecutive positions to concurrent appends", async () => {
    await Promise.all(
      Array.from({ length: 20 }, (_, i) => db.appendPhoto(profileId, `concurrent-${i}.jpg`)),
    );
    const photos = await db.listPhotos(profileId);
    expect(photos.map((photo) => photo.sort_order)).toEqual(
      Array.from({ length: 20 }, (_, i) => i),
    );
  });
});
