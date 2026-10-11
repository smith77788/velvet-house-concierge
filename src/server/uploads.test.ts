import { mkdtempSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import sharp from "sharp";
import { beforeAll, describe, expect, it, vi } from "vitest";

const dir = mkdtempSync(path.join(tmpdir(), "uploads-"));
vi.stubEnv("UPLOAD_DIR", dir);

let uploads: typeof import("./uploads");
beforeAll(async () => {
  uploads = await import("./uploads");
});

const photo = (width: number, height: number) =>
  sharp({ create: { width, height, channels: 3, background: "#884422" } })
    .jpeg()
    .withExif({ IFD0: { Make: "TestCam" } })
    .toBuffer();

describe("photo uploads", () => {
  it("stores a downscaled WebP without metadata", async () => {
    const name = await uploads.savePhoto(await photo(2400, 3200), ".jpg");
    expect(name).toMatch(/\.webp$/);
    const meta = await sharp(path.join(dir, name)).metadata();
    expect(meta.format).toBe("webp");
    expect(Math.max(meta.width!, meta.height!)).toBe(1600);
    expect(meta.exif).toBeUndefined();
  });

  it("serves a resized copy for ?w= and removes it with the photo", async () => {
    const name = await uploads.savePhoto(await photo(1200, 1600), ".jpg");
    const res = await uploads.serveUpload(`/uploads/${name}`, "?w=480");
    expect(res.headers.get("content-type")).toBe("image/webp");
    const meta = await sharp(Buffer.from(await res.arrayBuffer())).metadata();
    expect(meta.width).toBe(480);

    const variant = path.join(dir, ".variants", name.replace(/\.webp$/, ".w480.webp"));
    expect(existsSync(variant)).toBe(true);
    await uploads.deletePhotoFile(name);
    expect(existsSync(variant)).toBe(false);
    expect(existsSync(path.join(dir, name))).toBe(false);
  });

  it("ignores unsupported widths and refuses paths outside the folder", async () => {
    const name = await uploads.savePhoto(await photo(800, 1000), ".jpg");
    const res = await uploads.serveUpload(`/uploads/${name}`, "?w=123");
    expect((await sharp(Buffer.from(await res.arrayBuffer())).metadata()).width).toBe(800);
    expect((await uploads.serveUpload("/uploads/..%2Fsecret")).status).toBe(404);
    expect((await uploads.serveUpload("/uploads/.variants")).status).toBe(404);
  });
});
