import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { freshDatabase } from "@/test-utils/fresh-db";

// Photos reach the owners once, in encrypted archives; the next run sends only
// new or changed files, and scripts/restore-photos.mjs puts them back.
const url = process.env.TEST_DATABASE_URL;
const PASSWORD = "correct horse battery";

describe.skipIf(!url)("photo backup on Postgres", () => {
  const uploads = mkdtempSync(path.join(os.tmpdir(), "vhc-photos-"));
  const restored = mkdtempSync(path.join(os.tmpdir(), "vhc-photos-restored-"));
  const sentDir = mkdtempSync(path.join(os.tmpdir(), "vhc-photos-sent-"));
  let m: {
    db: typeof import("./db");
    photos: typeof import("./photo-backup");
    manifest: typeof import("./photo-backup-manifest");
  };

  beforeAll(async () => {
    process.env.DATABASE_URL = await freshDatabase(url!, "photo_backup");
    process.env.UPLOAD_DIR = uploads;
    vi.resetModules();
    m = {
      db: await import("./db"),
      photos: await import("./photo-backup"),
      manifest: await import("./photo-backup-manifest"),
    };
  }, 30_000);

  afterAll(async () => {
    await m.db.closeDb();
    for (const d of [uploads, restored, sentDir]) rmSync(d, { recursive: true, force: true });
  });

  const sent: string[] = [];
  const send = async (file: Buffer, name: string) => {
    // Two runs within one second share a name; keep both files apart.
    const kept = `${sent.length}-${name}`;
    writeFileSync(path.join(sentDir, kept), file);
    sent.push(kept);
    return { sent: 1, failed: [] };
  };

  it("sends each photo once and restores them onto an empty volume", async () => {
    writeFileSync(path.join(uploads, "one.jpg"), "first photo");
    writeFileSync(path.join(uploads, "two.webp"), "second photo");
    let first = await m.photos.runPhotoBackup(
      await m.manifest.buildPhotoAssetManifest(),
      PASSWORD,
      send,
    );
    expect(first).toMatchObject({ partsSent: 1, filesSent: 2, failed: [] });

    // Nothing new: nothing sent.
    first = await m.photos.runPhotoBackup(
      await m.manifest.buildPhotoAssetManifest(),
      PASSWORD,
      send,
    );
    expect(first.filesSent).toBe(0);
    expect(sent).toHaveLength(1);

    // A new photo and a replaced one go in the next archive.
    writeFileSync(path.join(uploads, "three.png"), "third photo");
    writeFileSync(path.join(uploads, "one.jpg"), "first photo, retouched");
    const next = await m.photos.runPhotoBackup(
      await m.manifest.buildPhotoAssetManifest(),
      PASSWORD,
      send,
    );
    expect(next.filesSent).toBe(2);
    expect(sent).toHaveLength(2);

    const archives = sent.map((n) => path.join(sentDir, n));
    const run = (mode: string) =>
      promisify(execFile)(process.execPath, ["scripts/restore-photos.mjs", mode, ...archives], {
        env: { ...process.env, BACKUP_PASSWORD: PASSWORD, UPLOAD_DIR: restored },
      });
    const dry = await run("--dry-run");
    expect(dry.stdout).toContain("to write=3");
    await run("--apply");
    expect(readFileSync(path.join(restored, "one.jpg"), "utf8")).toBe("first photo, retouched");
    expect(readFileSync(path.join(restored, "two.webp"), "utf8")).toBe("second photo");
    expect(readFileSync(path.join(restored, "three.png"), "utf8")).toBe("third photo");
    const again = await run("--apply");
    expect(again.stdout).toContain("written=0 already-present=3");
  }, 60_000);

  it("logs nothing when no owner received the archive", async () => {
    writeFileSync(path.join(uploads, "four.jpg"), "fourth photo");
    const failing = async () => ({ sent: 0, failed: ["1: HTTP 400"] });
    const r = await m.photos.runPhotoBackup(
      await m.manifest.buildPhotoAssetManifest(),
      PASSWORD,
      failing,
    );
    expect(r).toMatchObject({ partsSent: 0, failed: ["1: HTTP 400"] });
    const retry = await m.photos.runPhotoBackup(
      await m.manifest.buildPhotoAssetManifest(),
      PASSWORD,
      send,
    );
    expect(retry.filesSent).toBe(1);
  }, 30_000);
});
