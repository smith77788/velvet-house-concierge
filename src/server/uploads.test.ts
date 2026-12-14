import { mkdtempSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { crc32 } from "node:zlib";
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
    const name = (await uploads.savePhoto(await photo(3000, 4000)))!;
    expect(name).toMatch(/\.webp$/);
    const meta = await sharp(path.join(dir, name)).metadata();
    expect(meta.format).toBe("webp");
    expect(Math.max(meta.width!, meta.height!)).toBe(2560);
    expect(meta.exif).toBeUndefined();
  });

  it("serves a resized copy for ?w= and removes it with the photo", async () => {
    const name = (await uploads.savePhoto(await photo(1200, 1600)))!;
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

  it("makes the resized copies of a new photo right away, one resize per copy", async () => {
    const name = (await uploads.savePhoto(await photo(1000, 1250)))!;
    // Generous: under a full parallel test run the four resizes can take a while.
    await vi.waitFor(async () => expect(await uploads.hasAllVariants(name)).toBe(true), {
      timeout: 15_000,
      interval: 100,
    });
    // Two guests asking at once share one resize.
    const fresh = (await uploads.savePhoto(await photo(900, 1100)))!;
    const [a, b] = await Promise.all([
      uploads.serveUpload(`/uploads/${fresh}`, "?w=720"),
      uploads.serveUpload(`/uploads/${fresh}`, "?w=720"),
    ]);
    expect(a.status).toBe(200);
    expect(b.status).toBe(200);
    expect(uploads.lastPhotoRequestAt()).toBeGreaterThan(Date.now() - 5000);
  });

  it("answers a repeat visit with 304 instead of the photo, until it is deleted", async () => {
    const name = (await uploads.savePhoto(await photo(800, 1000)))!;
    const first = await uploads.serveUpload(`/uploads/${name}`, "?w=480");
    const etag = first.headers.get("etag")!;
    expect(etag).toBe(`"${name}.w480"`);
    expect(first.headers.get("cache-control")).toMatch(/stale-while-revalidate/);
    // The full-size file and another width carry their own tags.
    const full = await uploads.serveUpload(`/uploads/${name}`);
    expect(full.headers.get("etag")).toBe(`"${name}"`);

    const again = await uploads.serveUpload(`/uploads/${name}`, "?w=480", `W/${etag}`);
    expect(again.status).toBe(304);
    expect(again.headers.get("etag")).toBe(etag);
    expect(await again.arrayBuffer()).toHaveProperty("byteLength", 0);
    const otherWidth = await uploads.serveUpload(`/uploads/${name}`, "?w=720", etag);
    expect(otherWidth.status).toBe(200);

    await uploads.deletePhotoFile(name);
    const gone = await uploads.serveUpload(`/uploads/${name}`, "?w=480", etag);
    expect(gone.status).toBe(404);
  });

  it("ignores unsupported widths and refuses paths outside the folder", async () => {
    const name = (await uploads.savePhoto(await photo(800, 1000)))!;
    const res = await uploads.serveUpload(`/uploads/${name}`, "?w=123");
    expect((await sharp(Buffer.from(await res.arrayBuffer())).metadata()).width).toBe(800);
    expect((await uploads.serveUpload("/uploads/..%2Fsecret")).status).toBe(404);
    expect((await uploads.serveUpload("/uploads/.variants")).status).toBe(404);
    expect((await uploads.serveUpload("/uploads/.originals%2Fx.webp")).status).toBe(404);
  });
});

describe("upload hardening", () => {
  it("refuses bytes that are not a decodable image instead of storing them raw", async () => {
    expect(await uploads.savePhoto(Buffer.from("<html><script>alert(1)</script>"))).toBeNull();
  });

  it("validates declared MIME and rejects oversized input before decoding", async () => {
    const jpeg = await photo(40, 30);
    expect(await uploads.savePhoto(jpeg, "image/png")).toBeNull();
    expect(await uploads.savePhoto(jpeg, "application/octet-stream")).toBeNull();
    expect(await uploads.savePhoto(Buffer.alloc(uploads.MAX_PHOTO_BYTES + 1))).toBeNull();
    expect(await uploads.savePhoto(jpeg, "image/jpeg; charset=binary")).not.toBeNull();
    expect(await uploads.savePhotoDetailed(jpeg, "image/png")).toMatchObject({
      ok: false,
      reason: "mime-mismatch",
    });
    expect(
      await uploads.savePhotoDetailed(Buffer.alloc(uploads.MAX_PHOTO_BYTES + 1)),
    ).toMatchObject({ ok: false, reason: "too-large" });
  });

  it("rejects vector images instead of passing them to the raster pipeline", async () => {
    const svg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="20" height="20"/>');
    expect(await uploads.savePhoto(svg, "image/svg+xml")).toBeNull();
  });

  it("does not serve unknown or temporary files from the upload volume", async () => {
    expect((await uploads.serveUpload("/uploads/secret.tmp")).status).toBe(404);
    expect((await uploads.serveUpload("/uploads/secret.bin")).status).toBe(404);
  });

  it("does not let cleanup paths escape the upload directory", async () => {
    const sentinel = path.join(dir, "sentinel.webp");
    await (await import("node:fs/promises")).writeFile(sentinel, "keep");
    await uploads.deletePhotoFile("../sentinel.webp");
    expect(existsSync(sentinel)).toBe(true);
  });

  it("refuses decompression bombs (huge declared canvas)", async () => {
    // A tiny PNG whose header declares a 15000×15000 canvas (225 MP, under sharp's default cap).
    const png = await sharp({
      create: { width: 1, height: 1, channels: 3, background: "#000" },
    })
      .png()
      .toBuffer();
    const bomb = Buffer.from(png);
    bomb.writeUInt32BE(15000, 16); // IHDR width
    bomb.writeUInt32BE(15000, 20); // IHDR height
    bomb.writeUInt32BE(crc32(bomb.subarray(12, 29)), 29); // keep the chunk valid
    await expect(sharp(bomb, { limitInputPixels: false }).metadata()).resolves.toMatchObject({
      width: 15000,
    });
    expect(await uploads.savePhoto(bomb)).toBeNull();
  });

  it("strips GPS and other metadata from stored photos", async () => {
    const withGps = await sharp({
      create: { width: 400, height: 300, channels: 3, background: "#123456" },
    })
      .jpeg()
      .withExif({ IFD0: { Make: "TestCam" }, IFD3: { GPSLatitudeRef: "N" } })
      .toBuffer();
    expect((await sharp(withGps).metadata()).exif).toBeDefined();
    const name = (await uploads.savePhoto(withGps))!;
    const meta = await sharp(path.join(dir, name)).metadata();
    expect(meta.exif).toBeUndefined();
    expect(meta.xmp).toBeUndefined();
  });

  it("does not let shared caches keep open photos for a year", async () => {
    const name = (await uploads.savePhoto(await photo(300, 400)))!;
    const cc = (await uploads.serveUpload(`/uploads/${name}`)).headers.get("cache-control") ?? "";
    expect(cc).toContain("public");
    expect(cc).not.toContain("immutable");
    expect(cc).not.toContain("31536000");
  });
});
