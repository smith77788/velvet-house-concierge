import { createFileRoute } from "@tanstack/react-router";
import { CITIES } from "@/lib/cities";
import { fetchSitemapProfiles } from "@/lib/catalog.server";
import { SITEMAP_STATIC_ROUTES, resolveOrigin } from "@/lib/site";
import { buildSitemap, newest, type SitemapUrl } from "@/lib/sitemap";

// Dynamic /sitemap.xml (server route — no component, never rendered client-side).
// Origin: VITE_SITE_URL → runtime SITE_URL env → x-forwarded-host/proto → request URL.
// Contents: static public pages + every city + published public profiles (DB
// only; demo placeholders and the closed catalogue are never listed), each in
// every language with hreflang alternates. <lastmod> comes from the profiles'
// real update times (catalogue, home and city pages take their newest profile);
// pages without a known change time get none — dates are never invented.

type SitemapProfile = Awaited<ReturnType<typeof fetchSitemapProfiles>>[number];

async function publishedProfiles(): Promise<SitemapProfile[]> {
  try {
    return await fetchSitemapProfiles();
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
        const profiles = await publishedProfiles();
        const latest = newest(profiles.map((p) => p.lastmod));
        const entries: SitemapUrl[] = [
          ...SITEMAP_STATIC_ROUTES.map((e) =>
            e.path === "/" || e.path === "/profiles" ? { ...e, lastmod: latest } : e,
          ),
          ...CITIES.map((c) => ({
            path: `/cities/${c.slug}`,
            changefreq: "weekly" as const,
            priority: 0.8,
            lastmod: newest(profiles.filter((p) => p.citySlug === c.slug).map((p) => p.lastmod)),
          })),
          ...profiles.map((p) => ({
            path: `/profiles/${encodeURIComponent(p.id)}`,
            changefreq: "weekly" as const,
            priority: 0.7,
            lastmod: p.lastmod,
          })),
        ];

        return new Response(buildSitemap(origin, entries), {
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
