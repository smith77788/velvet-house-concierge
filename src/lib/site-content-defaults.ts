import { ru, type DictKey } from "./locales/ru";
import { en } from "./locales/en";
import type { EditableLocale } from "./site-content";

// Kept apart from site-content.ts, which the public site bundles: importing the
// English dictionary there put it in every page's main chunk. Only the admin
// (bot menu, /admin) needs the code defaults synchronously.

/** Default (code) text for a key, before any override. */
export function defaultText(locale: EditableLocale, key: DictKey): string {
  return (locale === "en" ? en[key] : undefined) ?? ru[key];
}
