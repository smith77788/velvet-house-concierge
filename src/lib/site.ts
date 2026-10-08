// Central site configuration.
// Owner-editable values (contacts, domain) are kept here so real data can be
// dropped in one place. Nothing here is invented as a factual claim.

/**
 * Public base URL used for canonical tags, Open Graph and the sitemap.
 * Set VITE_SITE_URL in the environment for production. The `.example` fallback
 * is an intentionally non-routable placeholder — replace it with the real domain.
 */
export const SITE_URL: string =
  (import.meta.env.VITE_SITE_URL as string | undefined)?.replace(/\/$/, "") ||
  "https://www.velvet-house.example";

export const BRAND = {
  name: "Velvet House",
  wordmark: ["VELVET", "HOUSE"] as const,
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

export type LocaleCode = "ru" | "en"; // "ar" ready — add to LOCALES + dictionary

export const LOCALES: { code: LocaleCode; label: string; dir: "ltr" | "rtl" }[] = [
  { code: "ru", label: "RU", dir: "ltr" },
  { code: "en", label: "EN", dir: "ltr" },
  // { code: "ar", label: "AR", dir: "rtl" }, // architecture is RTL-ready
];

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
    { property: "og:locale", content: "ru_RU" },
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
