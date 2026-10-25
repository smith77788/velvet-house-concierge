import { beforeAll, describe, expect, it } from "vitest";
import { freshDatabase } from "@/test-utils/fresh-db";

// «С кем работает модель» against a real Postgres: every choice the admin
// form offers is saved and read back. Runs only when TEST_DATABASE_URL is set.
const url = process.env.TEST_DATABASE_URL;

describe.skipIf(!url)("owner kind on Postgres", () => {
  let db: typeof import("./db");

  beforeAll(async () => {
    process.env.DATABASE_URL = await freshDatabase(url!, "owner_kind");
    db = await import("./db");
    await db.ensureSchema();
  });

  it("stores every choice an admin can pick", async () => {
    const id = await db.insertProfile({
      name: "Профиль",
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
      status: "draft",
      owner_kind: "house",
    });
    expect((await db.getProfileById(id))?.owner_kind).toBe("house");
    for (const kind of ["agency", "manager", "model", null] as const) {
      await db.updateProfile(id, { owner_kind: kind });
      expect((await db.getProfileById(id))?.owner_kind ?? null).toBe(kind);
    }
  });
});
