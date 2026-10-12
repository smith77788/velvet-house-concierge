import { describe, expect, it } from "vitest";
import { photoSrc, photoSrcSet } from "./image";

describe("responsive photo URLs", () => {
  it("adds widths without dropping a private-photo signature", () => {
    const url = "/uploads/photo.webp?t=123.sig";
    expect(photoSrc(url, 480)).toBe(`${url}&w=480`);
    expect(photoSrcSet(url)).toContain(`${url}&w=960 960w`);
  });

  it("leaves external URLs untouched", () => {
    expect(photoSrc("https://cdn.example/photo.jpg", 480)).toBe("https://cdn.example/photo.jpg");
    expect(photoSrcSet("https://cdn.example/photo.jpg")).toBeUndefined();
  });

  it("keeps URL fragments after the generated query", () => {
    expect(photoSrc("/uploads/photo.webp#gallery", 480)).toBe("/uploads/photo.webp?w=480#gallery");
  });
});
