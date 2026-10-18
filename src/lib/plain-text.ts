import type { LocaleCode } from "./site";

/**
 * Bot messages are stored as Telegram HTML ("<i>Запрос: …</i>"): show the
 * words, not the tags.
 */
export function plainText(html: string | null | undefined): string {
  return (html ?? "")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<[^>]+>/g, "")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, "&")
    .trim();
}

/** An event line with its ISO date ("2026-10-31 · Поездка") in the guest's format. */
export function readableDetail(detail: string, locale: LocaleCode): string {
  return plainText(detail).replace(/\b(\d{4})-(\d{2})-(\d{2})\b/g, (whole, y, m, d) => {
    const date = new Date(Number(y), Number(m) - 1, Number(d));
    return Number.isNaN(date.getTime())
      ? whole
      : date.toLocaleDateString(locale === "ar" ? "ar" : locale === "en" ? "en-GB" : "ru-RU", {
          day: "numeric",
          month: "long",
        });
  });
}
