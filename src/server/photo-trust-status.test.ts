import { describe, expect, it } from "vitest";
import { derivePhotoTrustStatus } from "./photo-trust-status";

describe("derivePhotoTrustStatus", () => {
  it("only publishes clear when all local photos are hashed and unmatched", () => {
    expect(derivePhotoTrustStatus({ totalPhotos: 3, localPhotos: 3, missingHashes: 0 }, 0)).toBe(
      "clear",
    );
  });

  it("keeps a profile pending while any local photo is not fingerprinted", () => {
    expect(derivePhotoTrustStatus({ totalPhotos: 3, localPhotos: 3, missingHashes: 1 }, 0)).toBe(
      "pending",
    );
  });

  it("never claims uniqueness for remote-only or mixed photo sources", () => {
    expect(derivePhotoTrustStatus({ totalPhotos: 1, localPhotos: 0, missingHashes: 0 }, 0)).toBe(
      "unavailable",
    );
    expect(derivePhotoTrustStatus({ totalPhotos: 2, localPhotos: 1, missingHashes: 0 }, 0)).toBe(
      "unavailable",
    );
  });

  it("prioritizes an active duplicate match over a complete hash set", () => {
    expect(derivePhotoTrustStatus({ totalPhotos: 2, localPhotos: 2, missingHashes: 0 }, 1)).toBe(
      "match",
    );
  });
});
