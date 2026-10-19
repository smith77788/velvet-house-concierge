// A neutral, self-declared placement label ("independent" / "agency").
// It is NOT a verification signal: the reviewed trust passport
// (publicTrustLabel) is separate and only shown after a manager review.

export type OwnerKind = "model" | "agency";

type Locale = "ru" | "en" | "ar";

const LABELS: Record<Locale, Record<OwnerKind, string>> = {
  ru: { model: "Личная анкета", agency: "Анкета от агентства" },
  en: { model: "Independent", agency: "Agency" },
  ar: { model: "مستقلة", agency: "وكالة" },
};

/** Public label for a profile's placement type, or null when unset. */
export function ownerKindLabel(
  kind: OwnerKind | null | undefined,
  locale: Locale = "ru",
): string | null {
  if (kind !== "model" && kind !== "agency") return null;
  return (LABELS[locale] ?? LABELS.ru)[kind];
}
