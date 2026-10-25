// A neutral placement label: who the model works with. It is NOT a
// verification signal: the reviewed trust passport (publicTrustLabel) is
// separate and only shown after a manager review.

export type OwnerKind = "model" | "agency" | "manager" | "house";

export const OWNER_KINDS: readonly OwnerKind[] = ["house", "agency", "manager", "model"];

type Locale = "ru" | "en" | "ar";

const LABELS: Record<Locale, Record<OwnerKind, string>> = {
  ru: {
    model: "Личная анкета",
    agency: "Анкета от агентства",
    manager: "Через менеджера",
    house: "Работает с нами",
  },
  en: { model: "Independent", agency: "Agency", manager: "Via a manager", house: "Works with us" },
  ar: { model: "مستقلة", agency: "وكالة", manager: "عبر مدير", house: "تعمل معنا" },
};

/** Public label for a profile's placement type, or null when unset. */
export function ownerKindLabel(
  kind: OwnerKind | null | undefined,
  locale: Locale = "ru",
): string | null {
  if (!kind || !OWNER_KINDS.includes(kind)) return null;
  return (LABELS[locale] ?? LABELS.ru)[kind];
}
