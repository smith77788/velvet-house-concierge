import { existsSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import sharp from "sharp";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { freshDatabase } from "@/test-utils/fresh-db";

// A stored photo gets its upscaled copy, the row follows it, and the original
// leaves the served folder (closed-catalogue privacy). Real Postgres and model.
const BASE = process.env.TEST_DATABASE_URL;

describe.skipIf(!BASE)("photo enhancement of stored photos (real DB)", () => {
  const dir = mkdtempSync(path.join(tmpdir(), "enhance-db-"));
  let sql: typeof import("@/server/db").sql;
  let enh: typeof import("./photo-enhance");
  let uploads: typeof import("./uploads");
  let profileId = "";

  beforeAll(async () => {
    vi.stubEnv("UPLOAD_DIR", dir);
    vi.stubEnv("PHOTO_ENHANCE_THREADS", "1");
    vi.stubEnv("PHOTO_ENHANCE_QUIET_MS", "0");
    process.env.DATABASE_URL = await freshDatabase(BASE!, "photo_enhance");
    const db = await import("@/server/db");
    sql = db.sql;
    await db.ensureSchema();
    enh = await import("./photo-enhance");
    uploads = await import("./uploads");
    [{ id: profileId }] = await sql()<{ id: string }[]>`
      INSERT INTO profiles (name, age, city_slug, status, private)
      VALUES ('Closed', 25, 'moscow', 'published', true) RETURNING id`;
  });

  afterAll(async () => {
    await sql().end();
    vi.unstubAllEnvs();
  });

  const store = async (name: string, width: number, height: number) => {
    const buf = await sharp({ create: { width, height, channels: 3, background: "#806040" } })
      .webp()
      .toBuffer();
    writeFileSync(path.join(dir, name), buf);
    const [row] = await sql()<{ id: string }[]>`
      INSERT INTO photos (profile_id, file_name, sort_order) VALUES (${profileId}, ${name}, 0)
      RETURNING id`;
    return row.id;
  };

  it("swaps a small photo for its upscaled copy and hides the original", async () => {
    const id = await store("1-small.webp", 160, 200);
    // A resized copy made before must not outlive the switch.
    await uploads.serveUpload("/uploads/1-small.webp", "?w=480");
    expect(await enh.enhanceStoredPhoto({ id, file_name: "1-small.webp" })).toBe("done");

    const [row] = await sql()<
      { file_name: string }[]
    >`SELECT file_name FROM photos WHERE id = ${id}`;
    expect(row.file_name).toBe("1-small-hd.webp");
    const meta = await sharp(path.join(dir, "1-small-hd.webp")).metadata();
    expect([meta.width, meta.height]).toEqual([640, 800]);
    expect(existsSync(path.join(dir, "1-small.webp"))).toBe(false);
    expect(existsSync(path.join(dir, ".originals", "1-small"))).toBe(true);
    expect(existsSync(path.join(dir, ".variants", "1-small.w480.webp"))).toBe(false);
    // The new copy's resized versions are made at once.
    for (const w of [480, 720, 960, 1440])
      expect(existsSync(path.join(dir, ".variants", `1-small-hd.w${w}.webp`))).toBe(true);

    // The new copy of a closed-catalogue photo still needs a signature.
    expect((await uploads.serveUpload("/uploads/1-small-hd.webp")).status).toBe(404);

    // Deleting the photo removes the kept original too.
    await uploads.deletePhotoFile("1-small-hd.webp");
    expect(existsSync(path.join(dir, ".originals", "1-small"))).toBe(false);
  }, 60_000);

  it("keeps large photos as they are and counts the work", async () => {
    const id = await store("2-large.webp", 2200, 1400);
    expect(await enh.enhanceStoredPhoto({ id, file_name: "2-large.webp" })).toBe("skipped");
    const [row] = await sql()<
      { file_name: string }[]
    >`SELECT file_name FROM photos WHERE id = ${id}`;
    expect(row.file_name).toBe("2-large.webp");
    expect(await enh.enhanceStats()).toEqual({ done: 1, skipped: 1, failed: 0, left: 0 });
    expect(await enh.enhanceStatusLine()).toContain("готово 1, в очереди 0");
    // The warm-up makes the missing resized copies of every stored photo.
    expect(await enh.warmAllVariants()).toBe(1);
    expect(existsSync(path.join(dir, ".variants", "2-large.w1440.webp"))).toBe(true);
    expect(await enh.warmAllVariants()).toBe(0);
  }, 60_000);
});
