import { createFileRoute } from "@tanstack/react-router";
import { CITIES } from "@/lib/cities";
import { fetchCatalog } from "@/lib/catalog.server";
import { PLACEHOLDER_PROFILES } from "@/lib/profiles";
import {
  DEFAULT_LOCALE,
  LOCALES,
  SITEMAP_STATIC_ROUTES,
  resolveOrigin,
  type LocaleCode,
  type SitemapEntry,
} from "@/lib/site";

// Dynamic /sitemap.xml (server route — no component, never rendered client-side).
// Origin: VITE_SITE_URL → runtime SITE_URL env → x-forwarded-host/proto → request URL.
// Contents: static public pages + every city + published profiles (DB only;
// demo placeholders are never listed). No <lastmod>: we don't fabricate dates.
// Every page is listed once per language (`?lang=xx`, Russian bare) with
// hreflang alternates, so search engines index each language version.

const PLACEHOLDER_IDS = new Set(PLACEHOLDER_PROFILES.map((p) => p.id));

const escapeXml = (s: string) =>
  s.replace(/[<>&'"]/g, (c) =>
    c === "<" ? "&lt;" : c === ">" ? "&gt;" : c === "&" ? "&amp;" : c === "'" ? "&apos;" : "&quot;",
  );

async function publishedProfileEntries(): Promise<SitemapEntry[]> {
  try {
    // Reuses the public catalogue server function (published profiles only).
    const profiles = await fetchCatalog();
    return profiles
      .filter((p) => !PLACEHOLDER_IDS.has(p.id))
      .map((p) => ({
        path: `/profiles/${encodeURIComponent(p.id)}`,
        changefreq: "weekly" as const,
        priority: 0.7,
      }));
  } catch (e) {
    console.error("[sitemap] profiles unavailable:", e);
    return [];
  }
}

export const Route = createFileRoute("/sitemap.xml")({
  server: {
    handlers: {
      GET: async ({ request }) => {
        const origin = resolveOrigin(request);
        const entries: SitemapEntry[] = [
          ...SITEMAP_STATIC_ROUTES,
          ...CITIES.map((c) => ({
            path: `/cities/${c.slug}`,
            changefreq: "weekly" as const,
            priority: 0.8,
          })),
          ...(await publishedProfileEntries()),
        ];

        const href = (path: string, locale: LocaleCode) =>
          escapeXml(
            origin +
              (path === "/" ? "" : path) /* matches canonical (localeUrl) */ +
              (locale === DEFAULT_LOCALE ? "" : `${path === "/" ? "/" : ""}?lang=${locale}`),
          );
        const alternates = (path: string) =>
          [
            ...LOCALES.map(
              (l) =>
                `    <xhtml:link rel="alternate" hreflang="${l.htmlLang}" href="${href(path, l.code)}"/>`,
            ),
            `    <xhtml:link rel="alternate" hreflang="x-default" href="${href(path, DEFAULT_LOCALE)}"/>`,
          ].join("\n");

        const body =
          `<?xml version="1.0" encoding="UTF-8"?>\n` +
          `<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml">\n` +
          entries
            .flatMap((e) =>
              LOCALES.map(
                (l) =>
                  `  <url>\n` +
                  `    <loc>${href(e.path, l.code)}</loc>\n` +
                  `${alternates(e.path)}\n` +
                  `    <changefreq>${e.changefreq}</changefreq>\n` +
                  `    <priority>${e.priority.toFixed(1)}</priority>\n` +
                  `  </url>`,
              ),
            )
            .join("\n") +
          `\n</urlset>\n`;

        return new Response(body, {
          status: 200,
          headers: {
            "content-type": "application/xml; charset=utf-8",
            "cache-control": "public, max-age=3600",
          },
        });
      },
    },
  },
});
