import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { freshDatabase } from "@/test-utils/fresh-db";

// Linked (external https) photos of closed profiles are copied into local
// storage so they go through signed links. Runs only with TEST_DATABASE_URL;
// downloads and storage are faked.
const url = process.env.TEST_DATABASE_URL;

describe.skipIf(!url)("copying linked photos of closed profiles", () => {
  let db: typeof import("./db");
  let migrate: typeof import("./photo-url-migration");

  const profile = (name: string, isPrivate: boolean) =>
    db.insertProfile({
      name,
      age: 24,
      city_slug: "moscow",
      languages: [],
      interests: [],
      short_intro: "",
      bio: "",
      height_cm: null,
      availability: "available",
      travel_available: true,
      featured: false,
      status: "published",
      private: isPrivate,
    });

  beforeAll(async () => {
    process.env.DATABASE_URL = await freshDatabase(url!, "photo_url_migration");
    db = await import("./db");
    migrate = await import("./photo-url-migration");
    await db.ensureSchema();
  });

  afterAll(async () => {
    await db?.closeDb();
  });

  it("copies closed profiles' link photos, keeps open ones and retries failures", async () => {
    const closed = await profile("Закрытая", true);
    const open = await profile("Открытая", false);
    await db.appendPhoto(closed, "https://img.example/ok.jpg");
    await db.appendPhoto(closed, "https://img.example/broken.jpg");
    await db.appendPhoto(closed, "1700000000000-local.webp");
    await db.appendPhoto(open, "https://img.example/open.jpg");

    let n = 0;
    const result = await migrate.localizeClosedProfileLinkPhotos({
      download: async (link) =>
        link.includes("broken")
          ? { ok: false, reason: "http-status" }
          : ({ ok: true, buffer: Buffer.from("img") } as never),
      save: async () => ({ ok: true, name: `copied-${++n}.webp` }),
      removeFile: async () => {},
    });
    expect(result).toEqual({ copied: 1, failed: 1 });

    const closedNames = (await db.listPhotos(closed)).map((p) => p.file_name).sort();
    expect(closedNames).toEqual(
      ["1700000000000-local.webp", "copied-1.webp", "https://img.example/broken.jpg"].sort(),
    );
    expect((await db.listPhotos(open)).map((p) => p.file_name)).toEqual([
      "https://img.example/open.jpg",
    ]);
  });
});
