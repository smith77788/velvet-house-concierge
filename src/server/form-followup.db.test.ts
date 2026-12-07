import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { freshDatabase } from "@/test-utils/fresh-db";

// Unfinished-request follow-up against a real Postgres.

const BASE = process.env.TEST_DATABASE_URL;

describe.skipIf(!BASE)("form follow-up (real DB)", () => {
  let db: typeof import("./db");
  let f: typeof import("./form-followup");

  const opened = (id: number, hoursAgo: number) =>
    db.sql()`UPDATE form_followups SET opened_at = now() - make_interval(mins => ${Math.round(hoursAgo * 60)})
             WHERE tg_user_id = ${id}`;
  const due = async () => (await f.takeDueFollowups()).map((d) => d.userId).sort();

  beforeAll(async () => {
    process.env.DATABASE_URL = await freshDatabase(BASE!, "followup");
    process.env.ADMIN_IDS = "1";
    db = await import("./db");
    f = await import("./form-followup");
    const crm = await import("./crm");
    await crm.ensureCrmSchema();
    await f.ensureFollowupSchema();
  });

  afterAll(async () => {
    await db.sql().end();
  });

  it("follows up once, after a pause, only when no request was sent", async () => {
    const pid = await db.insertProfile({
      age: 25,
      languages: ["ru"],
      interests: [],
      short_intro: "",
      bio: "",
      height_cm: null,
      availability: "available",
      travel_available: false,
      featured: false,
      status: "published",
      name: "Anna",
      city_slug: "moscow",
    });
    for (const id of [1, 10, 11, 12, 13, 14]) await f.noteFormOpen(id, pid);
    await f.noteFormOpen(15, "not-a-uuid");
    expect(await due()).toEqual([]); // too early

    for (const id of [1, 10, 11, 12, 13, 15]) await opened(id, 3);
    await opened(14, 72); // too late
    await db.insertLead({
      name: "x",
      city: "moscow",
      method: "telegram",
      contact: "@x",
      locale: "ru",
      tg_user_id: 11,
    });
    await db.sql()`INSERT INTO clients (tg_user_id, display_name, bot_blocked_at) VALUES (12, 'b', now())`;
    const { stopWelcome } = await import("./welcome");
    await stopWelcome(13);

    const got = await f.takeDueFollowups();
    expect(got.map((d) => d.userId).sort()).toEqual([10, 15]);
    expect(got.find((d) => d.userId === 10)).toMatchObject({ profileId: pid, profileName: "Anna" });
    expect(got.find((d) => d.userId === 15)).toMatchObject({ profileId: null, profileName: null });
    // Once: opening the form again soon after doesn't bring a second note.
    await f.noteFormOpen(10, pid);
    await opened(10, 3);
    expect(await due()).toEqual([]);

    // A stale profile falls back to the general contact flow, never a dead booking URL.
    await f.noteFormOpen(16, pid);
    await opened(16, 3);
    await db.sql()`UPDATE profiles SET updated_at = now() - interval '31 days' WHERE id = ${pid}`;
    expect(await f.takeDueFollowups()).toContainEqual({
      userId: 16,
      profileId: null,
      profileName: null,
      locale: null,
    });
  });
});
