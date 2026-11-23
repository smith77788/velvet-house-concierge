import { beforeAll, describe, expect, it } from "vitest";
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
});
