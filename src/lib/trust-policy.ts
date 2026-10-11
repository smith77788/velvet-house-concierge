export const TRUST_STATUSES = [
  "unverified",
  "pending",
  "verified",
  "rejected",
  "reverification",
] as const;

export type TrustStatus = (typeof TRUST_STATUSES)[number];
export type TrustRole = "owner" | "agency";

/** Only this state may receive a public reviewed/trusted badge. */
export function canShowVerifiedTrust(status: TrustStatus): boolean {
  return status === "verified";
}

/**
 * Public copy deliberately describes the reviewed relationship, never an
 * absolute identity guarantee. Agency representation is kept explicit so a
 * manager cannot be presented as the individual in the profile.
 */
export function publicTrustLabel(
  status: TrustStatus,
  role: TrustRole | null,
  locale: "ru" | "en" | "ar" = "ru",
): string {
  if (locale === "en") {
    if (status === "verified")
      return role === "agency" ? "Agency representation reviewed" : "Profile relationship reviewed";
    if (status === "pending") return "Review pending";
    if (status === "reverification") return "Review needed";
    if (status === "rejected") return "Not verified";
    return "Not reviewed";
  }
  if (locale === "ar") {
    if (status === "verified")
      return role === "agency" ? "تمت مراجعة تمثيل الوكالة" : "تمت مراجعة صلة الملف";
    if (status === "pending") return "المراجعة قيد الانتظار";
    if (status === "reverification") return "المراجعة مطلوبة";
    if (status === "rejected") return "غير موثّق";
    return "لم تتم المراجعة";
  }
  if (status === "verified")
    return role === "agency" ? "Связь с агентством проверена" : "Связь с профилем проверена";
  if (status === "pending") return "Заявка на проверке";
  if (status === "reverification") return "Нужна повторная проверка";
  if (status === "rejected") return "Профиль не проверен";
  return "Профиль не проверен";
}
