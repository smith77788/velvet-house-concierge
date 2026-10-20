import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { freshDatabase } from "@/test-utils/fresh-db";

// The bot's own messages honour the marketing stop list (real Postgres).

const BASE = process.env.TEST_DATABASE_URL;

describe.skipIf(!BASE)("outreach guard (real DB)", () => {
  let db: typeof import("./db");

  beforeAll(async () => {
    process.env.DATABASE_URL = await freshDatabase(BASE!, "outreach");
    process.env.MKT_PII_KEYS = `1:${"k".repeat(40)}`;
    process.env.MKT_PII_PEPPER = "p".repeat(40);
    process.env.ADMIN_IDS = "1";
    db = await import("./db");
    await (await import("./crm")).ensureCrmSchema();
  });

  afterAll(async () => {
    await db.sql().end();
  });

  it("skips people on the stop list in the welcome series and alerts", async () => {
    const { suppressHashes } = await import("./marketing/consent");
    const { identityHash } = await import("./marketing/pii");
    const w = await import("./welcome");
    const a = await import("./profile-alerts");
    await db.sql()`
      INSERT INTO clients (tg_user_id, display_name, bot_started_at, phones)
      VALUES (500, 'a', now() - interval '2 hours', '{}'),
             (501, 'b', now() - interval '2 hours', '{"+7 900 000-00-01"}'),
             (502, 'c', now() - interval '2 hours', '{}')`;
    // 500: erased; 501: complaint on their phone only.
    await suppressHashes(
      [{ kind: "tg_user_id", hash: identityHash("tg_user_id", 500)! }],
      "erased",
    );
    await suppressHashes(
      [{ kind: "phone", hash: identityHash("phone", "89000000001")! }],
      "complaint",
    );
    expect((await w.takeDueWelcome()).map((d) => d.userId)).toEqual([502]);

    // Alerts: an old opt-out doesn't cancel a newer /news, a final reason does.
    await suppressHashes(
      [{ kind: "tg_user_id", hash: identityHash("tg_user_id", 502)! }],
      "opt_out_button",
      new Date(Date.now() - 86_400_000),
    );
    for (const id of [500, 502]) await a.subscribeAlerts(id);
    await db.sql()`UPDATE profile_alerts SET created_at = now() - interval '1 hour'`;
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
    await db.addPhoto(pid, "a.jpg", 0);
    expect((await a.takeDueAlerts()).map((d) => d.userId)).toEqual([502]);
  });
});
