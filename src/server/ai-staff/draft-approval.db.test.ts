import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { freshDatabase } from "@/test-utils/fresh-db";

const url = process.env.TEST_DATABASE_URL;
describe.skipIf(!url)("atomic autopilot draft approval", () => {
  let mod: typeof import("./autopilot");
  let db: typeof import("../db");
  beforeAll(async () => {
    process.env.DATABASE_URL = await freshDatabase(url!, "draft_approval");
    db = await import("../db");
    mod = await import("./autopilot");
    await (await import("../scheduled-posts")).ensureScheduledPostsSchema();
  });
  beforeEach(async () => {
    await db.sql()`DELETE FROM scheduled_posts`;
  });
  const draft = (slotAt = new Date(Date.now() + 3600_000)) =>
    mod.saveDraft({
      slotAt,
      rubric: "how",
      photoFileId: "photo",
      caption: "Draft text",
      headline: "Headline",
      buttons: [[{ text: "Open", url: "https://example.com" }]],
    });

  it("allows only one concurrent approval and queues the current saved caption", async () => {
    const at = new Date(Date.now() + 3600_000);
    const id = await draft(at);
    await mod.updateDraftCaption(id, "Updated text", "Updated headline");
    const results = await Promise.all(
      Array.from({ length: 8 }, (_, i) =>
        mod.scheduleApprovedDraft(id, 77 + i, "@ChannelName", "ИИ · Как работает"),
      ),
    );
    expect(results.filter(Boolean)).toHaveLength(1);
    const rows = await db.sql()`SELECT * FROM scheduled_posts`;
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      channel: "@channelname",
      caption: "Updated text",
      photo_file_id: "photo",
      status: "pending",
    });
    expect(new Date(rows[0].publish_at).getTime()).toBe(at.getTime());
    expect((await mod.getDraft(id))?.status).toBe("scheduled");
    expect(await mod.scheduleApprovedDraft(id, 77, "@ChannelName", "ИИ · Как работает")).toBeNull();
  });

  it("rolls back the approval if the queue insert fails, then allows retry", async () => {
    const id = await draft();
    // A test-only constraint forces an insert failure after the draft UPDATE.
    await db.sql()`ALTER TABLE scheduled_posts ADD CONSTRAINT test_admin_positive CHECK (admin_tg_id > 0)`;
    try {
      await expect(mod.scheduleApprovedDraft(id, -1, "@channel", "ИИ · Test")).rejects.toThrow();
      expect((await mod.getDraft(id))?.status).toBe("pending");
      expect(await db.sql()`SELECT id FROM scheduled_posts`).toHaveLength(0);
      expect(await mod.scheduleApprovedDraft(id, 77, "@channel", "ИИ · Test")).not.toBeNull();
    } finally {
      await db.sql()`ALTER TABLE scheduled_posts DROP CONSTRAINT test_admin_positive`;
    }
  });

  it("does not consume a draft with an invalid channel or resurrect a skipped draft", async () => {
    const id = await draft();
    await expect(mod.scheduleApprovedDraft(id, 77, "", "ИИ · Test")).rejects.toThrow("Канал");
    expect((await mod.getDraft(id))?.status).toBe("pending");
    await mod.closeDraft(id, "skipped");
    expect(await mod.scheduleApprovedDraft(id, 77, "@channel", "ИИ · Test")).toBeNull();
    expect(await db.sql()`SELECT id FROM scheduled_posts`).toHaveLength(0);
  });

  it("moves approval of a past slot to a future publishing time", async () => {
    const id = await draft(new Date(Date.now() - 3600_000));
    const before = Date.now();
    const result = await mod.scheduleApprovedDraft(id, 77, "@channel", "ИИ · Test");
    expect(result!.publishAt.getTime()).toBeGreaterThanOrEqual(before + 59_000);
    expect(result!.publishAt.getTime()).toBeLessThanOrEqual(Date.now() + 61_000);
  });
});
