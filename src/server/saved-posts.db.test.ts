import { beforeAll, describe, expect, it } from "vitest";
import { freshDatabase } from "@/test-utils/fresh-db";

// Real Postgres only when TEST_DATABASE_URL is set (own empty database).
const url = process.env.TEST_DATABASE_URL;

describe.skipIf(!url)("saved posts (PostBot-style codes) on Postgres", () => {
  let mod: typeof import("./saved-posts");

  beforeAll(async () => {
    process.env.DATABASE_URL = await freshDatabase(url!, "saved_posts");
    await import("./db");
    mod = await import("./saved-posts");
  });

  it("saves a post, returns a short code, reads it back with buttons, and scopes by admin", async () => {
    const code = await mod.savePost(5001, {
      photoFileId: "FILEID_ABC",
      caption: "<b>Пост</b>\n18+",
      buttons: [[{ text: "Смотреть анкеты", url: "https://t.me/bot?startapp=profiles" }]],
      label: "Элита",
    });
    expect(code).toMatch(mod.SAVED_CODE_RE);

    const got = await mod.getSavedPost(code);
    expect(got).toBeTruthy();
    expect(got!.adminId).toBe(5001);
    expect(got!.photoFileId).toBe("FILEID_ABC");
    expect(got!.caption).toContain("18+");
    expect(got!.buttons[0]![0]!.url).toContain("startapp=profiles");
    expect(got!.label).toBe("Элита");

    // Another admin only sees their own.
    const mine = await mod.listSavedPosts(5001);
    expect(mine.some((p) => p.code === code)).toBe(true);
    expect(await mod.listSavedPosts(9999)).toHaveLength(0);

    // Delete is scoped to the owner.
    expect(await mod.deleteSavedPost(9999, code)).toBe(false);
    expect(await mod.getSavedPost(code)).toBeTruthy();
    expect(await mod.deleteSavedPost(5001, code)).toBe(true);
    expect(await mod.getSavedPost(code)).toBeNull();
  });

  it("rejects malformed codes without touching the database", async () => {
    expect(await mod.getSavedPost("BAD")).toBeNull();
    expect(await mod.getSavedPost("0000000")).toBeNull(); // 0 is not in the alphabet
  });
});
