import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { freshDatabase } from "@/test-utils/fresh-db";

// Real Postgres only when TEST_DATABASE_URL is set (own empty database).
const url = process.env.TEST_DATABASE_URL;

describe.skipIf(!url)("scheduled channel posts on Postgres", () => {
  let mod: typeof import("./scheduled-posts");

  beforeAll(async () => {
    process.env.DATABASE_URL = await freshDatabase(url!, "scheduled_posts");
    await import("./db");
    mod = await import("./scheduled-posts");
  });

  const base = {
    channel: "@house_channel",
    photoFileId: "FILEID_1",
    caption: "<b>Пост</b> 18+",
    buttons: [[{ text: "Смотреть анкеты", url: "https://t.me/bot?startapp=profiles" }]],
    label: "Элита",
  };

  it("stores a pending post, lists it, and reads buttons back", async () => {
    const future = new Date(Date.now() + 3_600_000);
    const id = await mod.schedulePost(9001, { ...base, publishAt: future });
    expect(id).toBeGreaterThan(0);
    const list = await mod.listScheduledPosts(9001);
    expect(list).toHaveLength(1);
    expect(list[0]!.id).toBe(id);
    expect(list[0]!.status).toBe("pending");
    expect(list[0]!.buttons[0]![0]!.url).toContain("startapp=profiles");
  });

  it("scopes cancel to the owning admin", async () => {
    const id = await mod.schedulePost(9002, {
      ...base,
      publishAt: new Date(Date.now() + 3_600_000),
    });
    expect(await mod.cancelScheduledPost(9003, id)).toBe(false); // not their post
    expect(await mod.cancelScheduledPost(9002, id)).toBe(true);
    expect(await mod.listScheduledPosts(9002)).toHaveLength(0);
  });

  it("claims only due posts, exactly once", async () => {
    const soon = new Date(Date.now() - 1000); // already due
    const later = new Date(Date.now() + 3_600_000); // not yet
    await mod.schedulePost(9004, { ...base, publishAt: soon });
    await mod.schedulePost(9004, { ...base, publishAt: later });
    const first = await mod.claimDuePost();
    expect(first).toBeTruthy();
    expect(first!.status).toBe("sent");
    // The future post is not claimed; the due one is not claimed twice.
    expect(await mod.claimDuePost()).toBeNull();
  });

  it("requeues a post after a temporary error, up to the attempt limit", async () => {
    const { sql } = await import("./db");
    const id = await mod.schedulePost(9005, { ...base, publishAt: new Date(Date.now() - 1000) });
    let claimed = await mod.claimDuePost();
    expect(claimed!.id).toBe(id);
    expect(await mod.retryLater(id, 60)).toBe(true);
    // Pending again, but not due yet.
    expect(await mod.claimDuePost()).toBeNull();
    expect((await mod.listScheduledPosts(9005))[0]!.attempts).toBe(1);
    // Exhaust the remaining tries.
    for (let i = 2; i < mod.MAX_PUBLISH_ATTEMPTS; i++) {
      await sql()`UPDATE scheduled_posts SET publish_at = now() - interval '1 second' WHERE id = ${id}`;
      claimed = await mod.claimDuePost();
      expect(claimed!.id).toBe(id);
      expect(await mod.retryLater(id, 60)).toBe(true);
    }
    await sql()`UPDATE scheduled_posts SET publish_at = now() - interval '1 second' WHERE id = ${id}`;
    expect((await mod.claimDuePost())!.id).toBe(id);
    expect(await mod.retryLater(id, 60)).toBe(false);
  });

  it("purges finished posts once they are old, never pending ones", async () => {
    const { sql } = await import("./db");
    const old = await mod.schedulePost(9006, {
      ...base,
      publishAt: new Date(Date.now() + 3_600_000),
    });
    const pending = await mod.schedulePost(9006, {
      ...base,
      publishAt: new Date(Date.now() + 3_600_000),
    });
    await sql()`UPDATE scheduled_posts SET status = 'sent', sent_at = now() - interval '100 days' WHERE id = ${old}`;
    await sql()`UPDATE scheduled_posts SET publish_at = now() - interval '200 days' WHERE id = ${pending}`;
    expect(await mod.purgeOldScheduledPosts(90)).toBe(1);
    const left = await sql()<
      { id: string }[]
    >`SELECT id FROM scheduled_posts WHERE id IN (${old}, ${pending})`;
    expect(left.map((r) => Number(r.id))).toEqual([pending]);
  });

  describe("autopilot cadence on the shared durable queue", () => {
    beforeEach(async () => {
      const { sql } = await import("./db");
      await sql()`DELETE FROM scheduled_posts`;
    });
    const due = () => new Date(Date.now() - 60_000);
    const ai = { ...base, label: "ИИ · Как это работает" };

    it("allows only one of concurrent close autoposts, including existing queue entries", async () => {
      await mod.schedulePost(9100, { ...ai, publishAt: due() });
      await mod.schedulePost(9101, { ...ai, publishAt: due() });
      const claimed = await Promise.all([mod.claimDuePost(), mod.claimDuePost()]);
      expect(claimed.filter((p) => p?.status === "sent")).toHaveLength(1);
      expect(claimed.filter((p) => p?.skipReason === "spacing")).toHaveLength(1);
      expect(await mod.claimDuePost()).toBeNull();
    });

    it("skips a day's backlog and still allows the current slot", async () => {
      await mod.schedulePost(9100, { ...ai, publishAt: new Date(Date.now() - 8 * 3600_000) });
      await mod.schedulePost(9100, { ...ai, publishAt: new Date(Date.now() - 3 * 3600_000) });
      await mod.schedulePost(9100, { ...ai, publishAt: due() });
      expect(await mod.claimDuePost()).toMatchObject({ status: "canceled", skipReason: "late" });
      expect(await mod.claimDuePost()).toMatchObject({ status: "canceled", skipReason: "late" });
      expect(await mod.claimDuePost()).toMatchObject({ status: "sent", skipReason: null });
    });

    it("uses the actual configured destination, not obsolete channels in queued posts", async () => {
      await mod.schedulePost(9100, { ...ai, channel: "@old_one", publishAt: due() });
      await mod.schedulePost(9100, { ...ai, channel: "@old_two", publishAt: due() });
      expect(await mod.claimDuePost("https://t.me/Current_Channel")).toMatchObject({
        status: "sent",
        channel: "@current_channel",
      });
      expect(await mod.claimDuePost("@CURRENT_CHANNEL")).toMatchObject({
        status: "canceled",
        skipReason: "spacing",
      });
    });

    it("keeps separate channel cadences and permits the next post after two hours", async () => {
      const { sql } = await import("./db");
      const first = await mod.schedulePost(9100, { ...ai, publishAt: due() });
      await mod.claimDuePost();
      await mod.schedulePost(9100, { ...ai, channel: "@other_channel", publishAt: due() });
      expect((await mod.claimDuePost())?.status).toBe("sent");
      await sql()`UPDATE scheduled_posts SET sent_at = now() - interval '121 minutes' WHERE id = ${first}`;
      await mod.schedulePost(9100, { ...ai, publishAt: due() });
      expect((await mod.claimDuePost())?.status).toBe("sent");
    });

    it("respects manual schedules but keeps an autopost away from a scheduled manual post", async () => {
      await mod.schedulePost(9100, { ...base, publishAt: due() });
      await mod.schedulePost(9100, { ...base, publishAt: due() });
      await mod.schedulePost(9100, { ...ai, publishAt: due() });
      expect((await mod.claimDuePost())?.status).toBe("sent");
      expect((await mod.claimDuePost())?.status).toBe("sent");
      expect((await mod.claimDuePost())?.skipReason).toBe("spacing");
    });

    it("does not count a failed send as a publication", async () => {
      const id = await mod.schedulePost(9100, { ...ai, publishAt: due() });
      await mod.claimDuePost();
      await mod.markFailed(id);
      await mod.schedulePost(9100, { ...ai, publishAt: due() });
      expect((await mod.claimDuePost())?.status).toBe("sent");
    });
  });
});
