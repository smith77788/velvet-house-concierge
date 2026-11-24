import { beforeAll, describe, expect, it } from "vitest";
import { freshDatabase } from "@/test-utils/fresh-db";

// Real Postgres only when TEST_DATABASE_URL is set (own empty database).
const url = process.env.TEST_DATABASE_URL;

describe.skipIf(!url)("Telegram file_id cache on Postgres", () => {
  let mod: typeof import("./tg-file-cache");
  let db: typeof import("./db");

  beforeAll(async () => {
    process.env.DATABASE_URL = await freshDatabase(url!, "tg_file_cache");
    db = await import("./db");
    mod = await import("./tg-file-cache");
  });

  const settle = async () => {
    // Saves are fire-and-forget; wait until the row lands.
    for (let i = 0; i < 50; i++) {
      await new Promise((r) => setTimeout(r, 20));
      const rows = await db.sql()`SELECT 1 FROM tg_file_cache`.catch(() => []);
      if (rows.length) return;
    }
  };

  it("keeps a file_id across a restart and forgets a rejected one", async () => {
    expect(await mod.cachedFileId("1:https://x/a.jpg")).toBeUndefined();
    mod.rememberFileId("1:https://x/a.jpg", "FILE_A");
    await settle();

    // A new process: memory is empty, the id comes back from the table.
    mod.resetFileIdCacheForTests();
    expect(await mod.cachedFileId("1:https://x/a.jpg")).toBe("FILE_A");

    mod.forgetFileId("1:https://x/a.jpg");
    await new Promise((r) => setTimeout(r, 100));
    mod.resetFileIdCacheForTests();
    expect(await mod.cachedFileId("1:https://x/a.jpg")).toBeUndefined();
  });
});
