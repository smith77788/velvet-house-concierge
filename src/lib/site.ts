// Central site configuration.
// Owner-editable values (contacts, domain) are kept here so real data can be
// dropped in one place. Nothing here is invented as a factual claim.

/**
 * Public base URL used for canonical tags, Open Graph and the sitemap.
 * Set VITE_SITE_URL in the environment for production. The `.example` fallback
 * is an intentionally non-routable placeholder — replace it with the real domain.
 */
/** "example.com/" → "https://example.com": a bare domain is a common entry in Railway. */
export function normalizeSiteUrl(raw: string | undefined): string | undefined {
  const v = raw?.trim().replace(/\/+$/, "");
  if (!v) return undefined;
  return /^https?:\/\//i.test(v) ? v : `https://${v}`;
}

const CONFIGURED_SITE_URL: string | undefined = normalizeSiteUrl(
  import.meta.env.VITE_SITE_URL as string | undefined,
);

export const SITE_URL: string = CONFIGURED_SITE_URL || "https://www.velvet-house.example";

/** True when VITE_SITE_URL was provided at build time (i.e. SITE_URL is not the placeholder). */
export const SITE_URL_CONFIGURED = Boolean(CONFIGURED_SITE_URL);

/**
 * Resolve the public origin for a server request (sitemap.xml / robots.txt).
 * Priority: VITE_SITE_URL → proxy headers (Railway / CDN) → request URL.
 * Never returns a trailing slash.
 */
export function resolveOrigin(request: Request): string {
  if (CONFIGURED_SITE_URL) return CONFIGURED_SITE_URL;
  // Runtime fallback for hosts where the variable is only present at runtime
  // (e.g. Railway service variables not passed as Docker build args).
  const env = (globalThis as { process?: { env?: Record<string, string | undefined> } }).process
    ?.env;
  const runtimeEnv = normalizeSiteUrl(env?.SITE_URL || env?.VITE_SITE_URL);
  if (runtimeEnv) return runtimeEnv;
  const url = new URL(request.url);
  const first = (v: string | null) => v?.split(",")[0]?.trim() || undefined;
  const host =
    first(request.headers.get("x-forwarded-host")) ?? request.headers.get("host") ?? url.host;
  const proto =
    first(request.headers.get("x-forwarded-proto")) ??
    (/^(localhost|127\.|0\.0\.0\.0|\[::1\])/.test(host) ? url.protocol.replace(":", "") : "https");
  return `${proto}://${host}`.replace(/\/$/, "");
}

/**
 * Indexable static routes for the sitemap. Keep in sync with src/routes/* when a
 * public page is added. Funnel/admin routes are intentionally excluded.
 */
export type SitemapEntry = {
  path: string;
  changefreq: "daily" | "weekly" | "monthly";
  priority: number;
};

export const SITEMAP_STATIC_ROUTES: SitemapEntry[] = [
  { path: "/", changefreq: "daily", priority: 1.0 },
  { path: "/profiles", changefreq: "daily", priority: 0.9 },
  { path: "/cities", changefreq: "weekly", priority: 0.9 },
  { path: "/services", changefreq: "monthly", priority: 0.7 },
  { path: "/premium", changefreq: "monthly", priority: 0.6 },
  { path: "/about", changefreq: "monthly", priority: 0.6 },
  { path: "/faq", changefreq: "monthly", priority: 0.6 },
  { path: "/contact", changefreq: "monthly", priority: 0.6 },
  { path: "/legal", changefreq: "monthly", priority: 0.3 },
];

/**
 * Paths disallowed in robots.txt (non-public or no-index funnels).
 * `/_serverFn/` is intentionally NOT blocked: the catalogue is fetched client-side
 * through server functions, and Googlebot must reach them to render listings.
 */
export const ROBOTS_DISALLOW = ["/admin", "/book/"];

export const BRAND = {
  name: "RASPUTIN",
  wordmark: ["RASPUTIN"] as const,
  // Short, factual descriptor. No unverifiable claims (years, awards, counts).
  taglineRu: "Частное международное агентство сопровождения и lifestyle-консьержа.",
  taglineEn: "A private international companionship & lifestyle concierge agency.",
};

/**
 * Contact channels. Values are owner-provided — left empty by default so the UI
 * shows an honest "provided on request" state instead of a fabricated number.
 * Fill these in to activate the buttons.
 */
export const CONTACTS = {
  telegram: "", // e.g. "https://t.me/username"
  whatsapp: "", // e.g. "https://wa.me/00000000000"
  email: "", // e.g. "concierge@velvet-house.example"
  phone: "", // e.g. "+000 00 000 00 00"
  hours: "10:00 – 22:00", // working hours displayed to clients
} as const;

/**
 * Locale registry. `enabled` controls the language switcher; a disabled locale
 * is scaffolded (types, dir, dictionary file) but not offered to users yet.
 * To launch Arabic: translate src/lib/locales/ar.ts, then set `enabled: true`.
 */
export type LocaleCode = "ru" | "en" | "ar";
export type TextDir = "ltr" | "rtl";

export type LocaleMeta = {
  code: LocaleCode;
  /** Short switcher label. */
  label: string;
  /** Native language name (for accessible labels). */
  nativeName: string;
  dir: TextDir;
  /** BCP-47 tag for <html lang> / hreflang. */
  htmlLang: string;
  /** Open Graph locale. */
  ogLocale: string;
  /** Offered in the language switcher / auto-detection. */
  enabled: boolean;
  /**
   * Dictionary used for keys this locale has not translated yet (before the
   * final Russian source-of-truth fallback). Untranslated copy is never invented.
   */
  fallback?: LocaleCode;
};

export const LOCALE_REGISTRY: Record<LocaleCode, LocaleMeta> = {
  ru: { code: "ru", label: "RU", nativeName: "Русский", dir: "ltr", htmlLang: "ru", ogLocale: "ru_RU", enabled: true },
  en: { code: "en", label: "EN", nativeName: "English", dir: "ltr", htmlLang: "en", ogLocale: "en_US", enabled: true },
  // Scaffold only — no Arabic copy yet. Enable after src/lib/locales/ar.ts is translated.
  ar: {
    code: "ar",
    label: "AR",
    nativeName: "العربية",
    dir: "rtl",
    htmlLang: "ar",
    ogLocale: "ar_AE",
    enabled: false,
    fallback: "en",
  },
};

/** Locales offered to users (language switcher + detection). */
export const LOCALES: LocaleMeta[] = Object.values(LOCALE_REGISTRY).filter((l) => l.enabled);

export const isEnabledLocale = (code: string | null | undefined): code is LocaleCode =>
  !!code &&
  Object.prototype.hasOwnProperty.call(LOCALE_REGISTRY, code) &&
  LOCALE_REGISTRY[code as LocaleCode].enabled;

export const localeDir = (code: LocaleCode): TextDir => LOCALE_REGISTRY[code]?.dir ?? "ltr";

export const DEFAULT_LOCALE: LocaleCode = "ru";

/**
 * Absolute URL for a given path, used by canonical tags, the sitemap and OG.
 * Always returns a trailing-slash-free absolute URL.
 */
export const absoluteUrl = (path = "/"): string => {
  const clean = path === "/" ? "" : `/${path.replace(/^\/+|\/+$/g, "")}`;
  return `${SITE_URL}${clean}`;
};

type SeoInput = {
  /** Page title without the brand suffix (the suffix is added automatically). */
  title: string;
  description: string;
  /** Route path, e.g. "/profiles" or "/cities/moscow". Powers canonical + og:url. */
  path?: string;
  /** Absolute image URL for social cards; falls back to the brand OG image. */
  image?: string;
  /** Set true on pages that should not be indexed (e.g. booking funnel, admin). */
  noindex?: boolean;
};

/**
 * Builds the `head()` payload (meta + canonical link) for a route.
 * Metadata is authored in the default locale (RU) to match SSR output and the
 * served `<html lang>`. Nothing here is an invented factual claim.
 */
export function seo({ title, description, path = "/", image, noindex }: SeoInput) {
  const fullTitle = title.includes(BRAND.name) ? title : `${title} — ${BRAND.name}`;
  const url = absoluteUrl(path);
  const ogImage = image ?? absoluteUrl("/og.jpg");

  const meta: Array<Record<string, string>> = [
    { title: fullTitle },
    { name: "description", content: description },
    // Open Graph
    { property: "og:type", content: "website" },
    { property: "og:site_name", content: BRAND.name },
    { property: "og:locale", content: LOCALE_REGISTRY[DEFAULT_LOCALE].ogLocale },
    { property: "og:title", content: fullTitle },
    { property: "og:description", content: description },
    { property: "og:url", content: url },
    { property: "og:image", content: ogImage },
    // Twitter / X
    { name: "twitter:card", content: "summary_large_image" },
    { name: "twitter:title", content: fullTitle },
    { name: "twitter:description", content: description },
    { name: "twitter:image", content: ogImage },
  ];

  if (noindex) meta.push({ name: "robots", content: "noindex, nofollow" });

  return {
    meta,
    links: [{ rel: "canonical", href: url }],
  };
}
