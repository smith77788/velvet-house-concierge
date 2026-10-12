import { describe, expect, it } from "vitest";
import { buildSitemap, newest } from "./sitemap";

describe("buildSitemap", () => {
  const xml = buildSitemap("https://x.test", [
    { path: "/", changefreq: "daily", priority: 1 },
    {
      path: "/profiles/a&b",
      changefreq: "weekly",
      priority: 0.7,
      lastmod: "2026-10-01T10:00:00.000Z",
    },
  ]);

  it("lists every page in every language with hreflang and x-default", () => {
    expect(xml.match(/<url>/g)).toHaveLength(6);
    expect(xml).toContain("<loc>https://x.test</loc>");
    expect(xml).toContain("<loc>https://x.test/?lang=ar</loc>");
    expect(xml).toContain('hreflang="x-default" href="https://x.test/profiles/a&amp;b"');
  });

  it("adds lastmod only when a real time is known", () => {
    expect(xml.match(/<lastmod>2026-10-01T10:00:00.000Z<\/lastmod>/g)).toHaveLength(3);
    expect(xml.match(/<lastmod>/g)).toHaveLength(3);
  });

  it("picks the newest time", () => {
    expect(newest([null, "2026-01-02T00:00:00.000Z", "2026-03-01T00:00:00.000Z"])).toBe(
      "2026-03-01T00:00:00.000Z",
    );
    expect(newest([null, undefined])).toBeUndefined();
  });
});
