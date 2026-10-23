import { createIsomorphicFn } from "@tanstack/react-start";
import { getRequest } from "@tanstack/react-start/server";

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

const PLACEHOLDER_SITE_URL = "https://www.trumpcurves.example";

const runtimeEnv = (): Record<string, string | undefined> | undefined =>
  (globalThis as { process?: { env?: Record<string, string | undefined> } }).process?.env;

/** Address from the environment: VITE_SITE_URL (build) or SITE_URL / WEBAPP_URL (runtime). */
function envOrigin(): string | undefined {
  if (CONFIGURED_SITE_URL) return CONFIGURED_SITE_URL;
  const env = runtimeEnv();
  const raw = normalizeSiteUrl(env?.SITE_URL || env?.VITE_SITE_URL || env?.WEBAPP_URL);
  if (!raw) return undefined;
  try {
    return new URL(raw).origin;
  } catch {
    return undefined;
  }
}

declare global {
  interface Window {
    /** Site address the server rendered with (see RootShell), so the client agrees. */
    __SITE_URL__?: string;
    /** Search console verification codes the server rendered with. */
    __SITE_VERIFY__?: SiteVerification;
  }
}

/**
 * Public site address for canonical links, hreflang, structured data and share
 * previews. Server: VITE_SITE_URL, then SITE_URL / WEBAPP_URL at runtime
 * (Railway service variables often reach only the running container), then
 * the request's own host. The browser reuses the value the server rendered.
 */
export const siteUrl = createIsomorphicFn()
  .server((): string => {
    const fromEnv = envOrigin();
    if (fromEnv) return fromEnv;
    try {
      return resolveOrigin(getRequest());
    } catch {
      return PLACEHOLDER_SITE_URL; // outside a request (tests, scripts)
    }
  })
  .client((): string => CONFIGURED_SITE_URL || window.__SITE_URL__ || window.location.origin);

/** Ownership codes for Google Search Console and Yandex Webmaster. */
export type SiteVerification = { google?: string; yandex?: string };

/**
 * Codes from the GOOGLE_SITE_VERIFICATION / YANDEX_VERIFICATION variables
 * (the `content` value of the meta tag each console gives). Rendered as
 * `<meta>` tags so the owner can confirm the site and submit the sitemap.
 */
export const siteVerification = createIsomorphicFn()
  .server((): SiteVerification => {
    const env = runtimeEnv();
    const clean = (v: string | undefined) => v?.trim().replace(/[^A-Za-z0-9_-]/g, "") || undefined;
    return {
      google: clean(env?.GOOGLE_SITE_VERIFICATION),
      yandex: clean(env?.YANDEX_VERIFICATION),
    };
  })
  .client((): SiteVerification => window.__SITE_VERIFY__ ?? {});

/**
 * Resolve the public origin for a server request (sitemap.xml / robots.txt).
 * Priority: VITE_SITE_URL → SITE_URL / WEBAPP_URL env → proxy headers → request URL.
 * Never returns a trailing slash.
 */
export function resolveOrigin(request: Request): string {
  const fromEnv = envOrigin();
  if (fromEnv) return fromEnv;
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
  { path: "/privileges", changefreq: "monthly", priority: 0.5 },
  { path: "/partners", changefreq: "monthly", priority: 0.5 },
  { path: "/about", changefreq: "monthly", priority: 0.6 },
  { path: "/faq", changefreq: "monthly", priority: 0.6 },
  { path: "/contact", changefreq: "monthly", priority: 0.6 },
  { path: "/verify", changefreq: "monthly", priority: 0.5 },
  { path: "/legal", changefreq: "monthly", priority: 0.3 },
];

/**
 * Paths disallowed in robots.txt (non-public or no-index funnels).
 * `/_serverFn/` is intentionally NOT blocked: the catalogue is fetched client-side
 * through server functions, and Googlebot must reach them to render listings.
 */
export const ROBOTS_DISALLOW = [
  "/admin",
  "/book/",
  "/me",
  "/watchlist",
  "/chats",
  "/request-room",
  "/quote-lock/",
];

export const BRAND = {
  name: "TRUMP CURVES",
  wordmark: ["TRUMP", "CURVES"] as const,
  // Short, factual descriptor. No unverifiable claims (years, awards, counts).
  taglineRu: "Частное международное агентство сопровождения и lifestyle-консьержа.",
  taglineEn: "A private international companionship & lifestyle concierge agency.",
  taglineAr: "وكالة دولية خاصة للمرافقة الراقية وخدمة كونسيرج لأسلوب الحياة.",
};

/**
 * Contact channels. Values are owner-provided — left empty by default so the UI
 * shows an honest "provided on request" state instead of a fabricated number.
 * Fill these in to activate the buttons.
 */
export const CONTACTS = {
  telegram: "", // e.g. "https://t.me/username"
  whatsapp: "", // e.g. "https://wa.me/00000000000"
  email: "", // e.g. "concierge@trumpcurves.example"
  phone: "", // e.g. "+000 00 000 00 00"
  hours: "10:00 – 22:00", // working hours displayed to clients
} as const;

/**
 * Locale registry. `enabled` controls the language switcher, `?lang=` URLs,
 * hreflang and the sitemap; a disabled locale is not offered or indexed.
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
  /** Locale for dates and numbers (Intl). */
  dateLocale: string;
  /** Offered in the language switcher / auto-detection. */
  enabled: boolean;
  /**
   * Dictionary used for keys this locale has not translated yet (before the
   * final Russian source-of-truth fallback). Untranslated copy is never invented.
   */
  fallback?: LocaleCode;
};

export const LOCALE_REGISTRY: Record<LocaleCode, LocaleMeta> = {
  ru: {
    code: "ru",
    label: "RU",
    nativeName: "Русский",
    dir: "ltr",
    htmlLang: "ru",
    ogLocale: "ru_RU",
    dateLocale: "ru-RU",
    enabled: true,
  },
  en: {
    code: "en",
    label: "EN",
    nativeName: "English",
    dir: "ltr",
    htmlLang: "en",
    ogLocale: "en_US",
    dateLocale: "en-GB",
    enabled: true,
  },
  ar: {
    code: "ar",
    label: "AR",
    nativeName: "العربية",
    dir: "rtl",
    htmlLang: "ar",
    ogLocale: "ar_AE",
    // Western digits, as is usual in the UAE.
    dateLocale: "ar-AE-u-nu-latn",
    enabled: true,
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
  return `${siteUrl()}${clean}`;
};

/** Language of a request, read from the `?lang=` search param (absent = default). */
export const localeFromSearch = (search: unknown): LocaleCode => {
  const lang = (search as { lang?: unknown } | undefined)?.lang;
  return typeof lang === "string" && isEnabledLocale(lang) ? lang : DEFAULT_LOCALE;
};

/**
 * Public URL of a page in a given language. The default locale lives at the
 * bare path; other languages add `?lang=xx` (the same URL the site links to).
 */
export const localeUrl = (path: string, locale: LocaleCode): string =>
  locale === DEFAULT_LOCALE
    ? absoluteUrl(path)
    : `${absoluteUrl(path)}${path === "/" ? "/" : ""}?lang=${locale}`;

/** Copy in every language, or one string used for all of them. */
export type Localized = string | ({ ru: string } & Partial<Record<LocaleCode, string>>);

export const pick = (v: Localized, locale: LocaleCode): string => {
  if (typeof v === "string") return v;
  const fb = LOCALE_REGISTRY[locale].fallback;
  return v[locale] ?? (fb ? v[fb] : undefined) ?? v.ru;
};

type SeoInput = {
  /** Page title without the brand suffix (the suffix is added automatically). */
  title: Localized;
  description: Localized;
  /** Route path, e.g. "/profiles" or "/cities/moscow". Powers canonical + og:url. */
  path?: string;
  /** Language the page is rendered in (from the `?lang=` param). */
  locale?: LocaleCode;
  /** Absolute image URL for social cards; falls back to the brand OG image. */
  image?: string;
  /** Set true on pages that should not be indexed (e.g. booking funnel, admin). */
  noindex?: boolean;
  /** schema.org objects emitted as JSON-LD for this page. */
  jsonLd?: object[];
};

/** `<script type="application/ld+json">` payload safe to inline in HTML. */
export const jsonLdScript = (data: object) => ({
  type: "application/ld+json",
  children: JSON.stringify(data).replace(/</g, "\\u003c"),
});

/**
 * Builds the `head()` payload for a route: localized title/description,
 * canonical, hreflang alternates for every enabled language, Open Graph and
 * optional JSON-LD. Nothing here is an invented factual claim.
 */
export function seo({
  title,
  description,
  path = "/",
  locale = DEFAULT_LOCALE,
  image,
  noindex,
  jsonLd,
}: SeoInput) {
  const t = pick(title, locale);
  const desc = pick(description, locale);
  const fullTitle = t.toLocaleUpperCase().includes(BRAND.name.toLocaleUpperCase())
    ? t
    : `${t} — ${BRAND.name}`;
  const url = localeUrl(path, locale);
  const ogImage = image ?? absoluteUrl("/brand/trump-curves-og.jpg");

  const meta: Array<Record<string, string>> = [
    { title: fullTitle },
    { name: "description", content: desc },
    // Open Graph
    { property: "og:type", content: "website" },
    { property: "og:site_name", content: BRAND.name },
    { property: "og:locale", content: LOCALE_REGISTRY[locale].ogLocale },
    { property: "og:title", content: fullTitle },
    { property: "og:description", content: desc },
    { property: "og:url", content: url },
    { property: "og:image", content: ogImage },
    // The size is known only for the brand card; a profile photo has its own.
    ...(image
      ? []
      : [
          { property: "og:image:width", content: "1200" },
          { property: "og:image:height", content: "630" },
        ]),
    { property: "og:image:alt", content: fullTitle },
    // Twitter / X
    { name: "twitter:card", content: "summary_large_image" },
    { name: "twitter:title", content: fullTitle },
    { name: "twitter:description", content: desc },
    { name: "twitter:image", content: ogImage },
  ];

  if (noindex) meta.push({ name: "robots", content: "noindex, nofollow" });

  const links: Array<Record<string, string>> = [{ rel: "canonical", href: url }];
  if (!noindex) {
    for (const l of LOCALES)
      links.push({ rel: "alternate", hrefLang: l.htmlLang, href: localeUrl(path, l.code) });
    links.push({ rel: "alternate", hrefLang: "x-default", href: localeUrl(path, DEFAULT_LOCALE) });
  }

  return { meta, links, scripts: (jsonLd ?? []).map(jsonLdScript) };
}

/** schema.org BreadcrumbList for a trail of [name, path] pairs. */
export const breadcrumbs = (trail: Array<[string, string]>, locale: LocaleCode) => ({
  "@context": "https://schema.org",
  "@type": "BreadcrumbList",
  itemListElement: trail.map(([name, path], i) => ({
    "@type": "ListItem",
    position: i + 1,
    name,
    item: localeUrl(path, locale),
  })),
});
