// "Updated 3 days ago" on a profile: a guest's first doubt about any catalogue
// is whether the person behind the card is still there. Shown only while it
// is recent; an old date would raise the doubt instead of answering it.

export const FRESH_DAYS = 30;

/** Whole days since `iso` (0 = today), or null when unknown or in the future. */
export function daysSince(iso: string | null | undefined, now = Date.now()): number | null {
  if (!iso) return null;
  const t = Date.parse(iso);
  if (!Number.isFinite(t) || t > now + 60_000) return null;
  return Math.floor((now - t) / 86_400_000);
}

/**
 * Server-side check for actions that target a published profile: the profile
 * must have a real, not future-dated update time. Age alone never hides a
 * profile: a published profile stays public until a manager hides it, and
 * FRESH_DAYS only decides how long the "updated N days ago" label is shown.
 */
export function hasPublicUpdateDate(
  updatedAt: string | null | undefined,
  now = Date.now(),
): boolean {
  if (!updatedAt) return false;
  const timestamp = Date.parse(updatedAt);
  return Number.isFinite(timestamp) && timestamp <= now;
}

export function freshnessLabel(
  iso: string | null | undefined,
  locale = "ru",
  now = Date.now(),
): string | null {
  const d = daysSince(iso, now);
  if (d === null || d > FRESH_DAYS) return null;
  if (locale === "ru") {
    if (d === 0) return "Анкета обновлена сегодня";
    if (d === 1) return "Анкета обновлена вчера";
    const n10 = d % 10;
    const n100 = d % 100;
    const word =
      n10 === 1 && n100 !== 11
        ? "день"
        : n10 >= 2 && n10 <= 4 && (n100 < 12 || n100 > 14)
          ? "дня"
          : "дней";
    return `Анкета обновлена ${d} ${word} назад`;
  }
  if (locale === "ar") {
    if (d === 0) return "تم تحديث الملف اليوم";
    if (d === 1) return "تم تحديث الملف أمس";
    return `تم تحديث الملف قبل ${d} يوماً`;
  }
  if (d === 0) return "Profile updated today";
  if (d === 1) return "Profile updated yesterday";
  return `Profile updated ${d} days ago`;
}
