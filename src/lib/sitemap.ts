import { DEFAULT_LOCALE, LOCALES, type LocaleCode, type SitemapEntry } from "./site";

/** A sitemap page; `lastmod` only when a real change time is known (never invented). */
export type SitemapUrl = SitemapEntry & { lastmod?: string | null };

const escapeXml = (s: string) =>
  s.replace(/[<>&'"]/g, (c) =>
    c === "<" ? "&lt;" : c === ">" ? "&gt;" : c === "&" ? "&amp;" : c === "'" ? "&apos;" : "&quot;",
  );

/** Newest of the given ISO times (or undefined when none is known). */
export const newest = (times: Array<string | null | undefined>): string | undefined =>
  times.reduce<string | undefined>((max, t) => (t && (!max || t > max) ? t : max), undefined);

/**
 * sitemap.xml body: every page once per enabled language (`?lang=xx`, Russian
 * bare — the same URLs as the canonical tags), each with hreflang alternates
 * and x-default.
 */
export function buildSitemap(origin: string, entries: SitemapUrl[]): string {
  const href = (path: string, locale: LocaleCode) =>
    escapeXml(
      origin +
        (path === "/" ? "" : path) +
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

  return (
    `<?xml version="1.0" encoding="UTF-8"?>\n` +
    `<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml">\n` +
    entries
      .flatMap((e) =>
        LOCALES.map(
          (l) =>
            `  <url>\n` +
            `    <loc>${href(e.path, l.code)}</loc>\n` +
            (e.lastmod ? `    <lastmod>${escapeXml(e.lastmod)}</lastmod>\n` : "") +
            `${alternates(e.path)}\n` +
            `    <changefreq>${e.changefreq}</changefreq>\n` +
            `    <priority>${e.priority.toFixed(1)}</priority>\n` +
            `  </url>`,
        ),
      )
      .join("\n") +
    `\n</urlset>\n`
  );
}
