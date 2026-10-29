import { describe, expect, it } from "vitest";
import { createHash } from "node:crypto";
import { encryptBackup } from "./backup-crypto";
import { openPhotoArchive, packPhotoArchive, planPhotoBackup } from "./photo-backup";

const entry = (name: string, bytes: number, sha = "a".repeat(64)) => ({ name, bytes, sha256: sha });

describe("planPhotoBackup", () => {
  it("sends only new or changed photos, in parts under the size limit", () => {
    const files = [entry("a.jpg", 40), entry("b.jpg", 40), entry("c.jpg", 40), entry("d.jpg", 40)];
    const done = new Map([
      ["a.jpg", "a".repeat(64)],
      ["b.jpg", "b".repeat(64)],
    ]);
    const plan = planPhotoBackup(files, done, 100, 10);
    expect(plan.parts.map((p) => p.map((f) => f.name))).toEqual([["b.jpg", "c.jpg"], ["d.jpg"]]);
    expect(plan.oversized).toEqual([]);
    expect(plan.deferred).toBe(0);
  });

  it("reports files that never fit and defers parts beyond the run limit", () => {
    const files = [
      entry("big.jpg", 500),
      entry("a.jpg", 60),
      entry("b.jpg", 60),
      entry("c.jpg", 60),
    ];
    const plan = planPhotoBackup(files, new Map(), 100, 2);
    expect(plan.oversized.map((f) => f.name)).toEqual(["big.jpg"]);
    expect(plan.parts.map((p) => p.map((f) => f.name))).toEqual([["a.jpg"], ["b.jpg"]]);
    expect(plan.deferred).toBe(1);
  });

  it("never plans a file with an unsafe name", () => {
    const plan = planPhotoBackup([entry("../x.jpg", 1), entry(".hidden.jpg", 1)], new Map(), 100);
    expect(plan.parts).toEqual([]);
  });
});

describe("photo archive", () => {
  const data = new Uint8Array([1, 2, 3, 4, 5]);
  const sha = createHash("sha256").update(data).digest("hex");

  it("round-trips through encryption and checks every hash", () => {
    const zip = packPhotoArchive([{ entry: entry("p.jpg", 5, sha), data }], "2026-10-29T00:00:00Z");
    const file = encryptBackup(Buffer.from(zip), "correct horse battery");
    const { manifest, photos } = openPhotoArchive(file, "correct horse battery");
    expect(manifest.files.map((f) => f.name)).toEqual(["p.jpg"]);
    expect([...photos.get("p.jpg")!]).toEqual([...data]);
    expect(() => openPhotoArchive(file, "wrong password!!")).toThrow();
  });

  it("rejects an archive whose photo does not match the manifest", () => {
    const zip = packPhotoArchive([{ entry: entry("p.jpg", 5, "0".repeat(64)), data }]);
    const file = encryptBackup(Buffer.from(zip), "correct horse battery");
    expect(() => openPhotoArchive(file, "correct horse battery")).toThrow(/hash/);
  });
});
