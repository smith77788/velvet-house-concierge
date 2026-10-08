import { createFileRoute } from "@tanstack/react-router";
import { BRAND, ROBOTS_DISALLOW, resolveOrigin } from "@/lib/site";

// Dynamic /robots.txt (server route). The Sitemap line uses the resolved public
// origin so it is correct on any domain (VITE_SITE_URL or Railway proxy headers).
export const Route = createFileRoute("/robots.txt")({
  server: {
    handlers: {
      GET: ({ request }) => {
        const origin = resolveOrigin(request);
        const body = [
          `# ${BRAND.name}`,
          "User-agent: *",
          "Allow: /",
          ...ROBOTS_DISALLOW.map((p) => `Disallow: ${p}`),
          "",
          `Sitemap: ${origin}/sitemap.xml`,
          "",
        ].join("\n");
        return new Response(body, {
          status: 200,
          headers: {
            "content-type": "text/plain; charset=utf-8",
            "cache-control": "public, max-age=3600",
          },
        });
      },
    },
  },
});
