import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { freshDatabase } from "@/test-utils/fresh-db";

// Report decisions act only on reported profiles ("<name>_report_decide").

const BASE = process.env.TEST_DATABASE_URL;

describe.skipIf(!BASE)("report decisions (real DB)", () => {
  let db: typeof import("./db");

  beforeAll(async () => {
    process.env.DATABASE_URL = await freshDatabase(BASE!, "report_decide");
    db = await import("./db");
    await db.ensureSchema();
  });

  afterAll(async () => {
    await db.closeDb();
  });

  const profile = () =>
    db.insertProfile({
      name: "Вера",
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

  it("refuses to hide a profile nobody reported", async () => {
    const { resolveReports } = await import("./listing-actions");
    const id = await profile();
    expect(await resolveReports(id, "hide")).toMatchObject({ ok: false });
    expect((await db.getProfileById(id))?.status).toBe("published");
  });

  it("hides a reported profile and closes its reports", async () => {
    const { resolveReports } = await import("./listing-actions");
    const { addReport, hasOpenReports } = await import("./listings");
    const id = await profile();
    await addReport({ profileId: id, reporterId: 42, reason: "photos" });
    expect(await resolveReports(id, "hide")).toMatchObject({ ok: true });
    expect((await db.getProfileById(id))?.status).toBe("draft");
    expect(await hasOpenReports(id)).toBe(false);
  });
});
