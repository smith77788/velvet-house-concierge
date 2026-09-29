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
