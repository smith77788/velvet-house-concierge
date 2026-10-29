import { describe, expect, it } from "vitest";
import { catalogOnFirstPaint } from "./catalog-routes";

describe("catalogOnFirstPaint", () => {
  it("preloads the catalogue where profiles show at once", () => {
    for (const p of [
      "/",
      "/profiles",
      "/profiles/abc",
      "/cities/moscow",
      "/book/x",
      "/me",
      "/premium/",
    ])
      expect(catalogOnFirstPaint(p), p).toBe(true);
  });

  it("keeps it out of pages without profiles", () => {
    for (const p of [
      "/faq",
      "/contact",
      "/about",
      "/chats",
      "/admin",
      "/legal",
      "/profilesx",
      "/meet",
    ])
      expect(catalogOnFirstPaint(p), p).toBe(false);
  });
});
