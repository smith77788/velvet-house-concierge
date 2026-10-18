import { describe, expect, it } from "vitest";
import { buildPhotoAssetManifest } from "./photo-backup-manifest";

describe("buildPhotoAssetManifest", () => {
  it("does not accept an invalid file cap", async () => {
    const result = await buildPhotoAssetManifest(0);
    expect(result.files).toEqual([]);
    expect(result.truncated).toBe(false);
    expect(result.generatedAt).toMatch(/^\d{4}-\d{2}-\d{2}T/);
  });
});
