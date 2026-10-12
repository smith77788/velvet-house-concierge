import { cityName, languageLabel } from "./cities";
import type { LocaleCode } from "./site";
import type { ProfileRow } from "./profiles";

// Profiles are written by the owner in Russian. An English or Arabic visitor
// must not land on a wall of Cyrillic with no explanation: the intro line is
// built from the profile's facts in their language, and Russian free text is
// labelled and marked lang="ru" (so it also renders left-to-right on Arabic
// pages and is read correctly by screen readers and search engines).

const CYRILLIC = /[Ѐ-ӿ]/;

/** True when owner-written text needs a "written in Russian" marker for this visitor. */
export const isForeignText = (s: string, locale: LocaleCode): boolean =>
  locale !== "ru" && CYRILLIC.test(s);

/** `lang`/`dir` for owner text shown on a non-Russian page. */
export const ownerTextAttrs = (s: string, locale: LocaleCode) =>
  isForeignText(s, locale) ? ({ lang: "ru", dir: "ltr" } as const) : {};

const JOIN = { ru: " и ", en: " and ", ar: " و" } as const;

function listLanguages(langs: string[], locale: LocaleCode): string {
  const names = langs.map((l) => languageLabel(l, locale));
  if (names.length < 2) return names.join("");
  return `${names.slice(0, -1).join(locale === "ar" ? "، " : ", ")}${JOIN[locale]}${names[names.length - 1]}`;
}

/** One-line intro in the visitor's language (the owner's own line for Russian). */
export function profileIntro(
  p: Pick<ProfileRow, "shortIntro" | "citySlug" | "languages">,
  locale: LocaleCode,
): string {
  if (locale === "ru" || (p.shortIntro && !isForeignText(p.shortIntro, locale)))
    return p.shortIntro;
  const city = cityName(p.citySlug, locale);
  const langs = listLanguages(p.languages, locale);
  if (locale === "ar") return `مرافقة في ${city}${langs ? ` · تتحدث ${langs}` : ""}`;
  return `Companion in ${city}${langs ? ` · speaks ${langs}` : ""}`;
}

/** Small label above owner text that is in Russian. */
export const WRITTEN_IN_RUSSIAN: Record<LocaleCode, string> = {
  ru: "",
  en: "Written in Russian",
  ar: "النص باللغة الروسية",
};
