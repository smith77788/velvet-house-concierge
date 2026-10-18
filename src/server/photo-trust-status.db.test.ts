import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { freshDatabase } from "@/test-utils/fresh-db";

const url = process.env.TEST_DATABASE_URL;

describe.skipIf(!url)("photo trust read-model on Postgres", () => {
  let db: typeof import("./db");
  let photoHash: typeof import("./photo-hash");
  let photoTrust: typeof import("./photo-trust-status");

  const profile = (name: string) =>
    db.insertProfile({
      name,
      age: 25,
      city_slug: "moscow",
      languages: [],
      interests: [],
      short_intro: "",
      bio: "",
      height_cm: null,
      availability: "available",
      travel_available: false,
      featured: false,
      status: "published",
    });

  beforeAll(async () => {
    process.env.DATABASE_URL = await freshDatabase(url!, "photo_trust_status");
    db = await import("./db");
    photoHash = await import("./photo-hash");
    photoTrust = await import("./photo-trust-status");
    await db.ensureSchema();
    await photoHash.ensurePhotoHashSchema();
    await photoTrust.ensurePhotoTrustStatusSchema();
  });

  afterAll(async () => {
    await db?.closeDb();
  });

  it("publishes a clear snapshot, invalidates match decisions, and fails closed on changes", async () => {
    const first = await profile("First");
    const second = await profile("Second");
    const s = db.sql();
    const [{ id: firstPhoto }] = await s<{ id: string }[]>`
      INSERT INTO photos (profile_id, file_name, sort_order)
      VALUES (${first}, 'first.jpg', 0) RETURNING id`;
    const [{ id: secondPhoto }] = await s<{ id: string }[]>`
      INSERT INTO photos (profile_id, file_name, sort_order)
      VALUES (${second}, 'second.jpg', 0) RETURNING id`;
    const hash = "0000000000000000";
    await s`
      INSERT INTO photo_hashes (photo_id, profile_id, file_name, hash)
      VALUES (${firstPhoto}, ${first}, 'first.jpg', ${hash}),
        (${secondPhoto}, ${second}, 'second.jpg', ${hash})`;

    await photoTrust.rebuildPhotoTrustStatuses();
    expect((await photoTrust.photoTrustFor([first, second])).get(first)).toMatchObject({
      status: "match",
      matchCount: 1,
    });

    await photoHash.markPhotoMatchOk(photoHash.pairKey(firstPhoto, secondPhoto), "manager");
    expect(await photoTrust.photoTrustNeedsRebuild()).toBe(true);
    expect((await photoTrust.photoTrustFor([first, second])).get(first)).toMatchObject({
      status: "pending",
    });

    await photoTrust.rebuildPhotoTrustStatuses();
    expect(await photoTrust.photoTrustNeedsRebuild()).toBe(false);
    expect((await photoTrust.photoTrustFor([first, second])).get(first)).toMatchObject({
      status: "clear",
      matchCount: 0,
    });

    const [{ id: replacement }] = await s<{ id: string }[]>`
      INSERT INTO photos (profile_id, file_name, sort_order)
      VALUES (${first}, 'replacement.jpg', 1) RETURNING id`;
    expect(replacement).toBeTruthy();
    expect(await photoTrust.photoTrustNeedsRebuild()).toBe(true);
    expect((await photoTrust.photoTrustFor([first])).get(first)).toMatchObject({
      status: "pending",
    });
  }, 30_000);
});
