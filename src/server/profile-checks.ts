import { complianceFor } from "./compliance";
import { lastVideoChecks } from "./video-check";
import { photoTrustFor } from "./photo-trust-status";
import { TRUST_PASSPORT_EXPIRY_DAYS } from "./trust-passport";
import type { ProfileChecks } from "@/lib/profiles";

function checkDate(value: string | null | undefined): number | null {
  if (!value) return null;
  const parsed = new Date(value).getTime();
  return Number.isFinite(parsed) ? parsed : null;
}

/**
 * Public profile checks must fail closed when an age review is revoked or
 * expired. Legacy rows without an explicit expiry use the same policy as the
 * trust passport instead of becoming valid forever.
 */
export function isAgeCheckCurrent(
  record:
    | {
        ageCheckedAt: string | null;
        ageExpiresAt: string | null;
        ageRevokedAt: string | null;
      }
    | null
    | undefined,
  now: Date | string | number = Date.now(),
): boolean {
  const nowValue =
    now instanceof Date ? now.getTime() : typeof now === "number" ? now : checkDate(now);
  if (nowValue === null || nowValue === undefined) return false;
  if (!record || record.ageRevokedAt) return false;
  const checkedAt = checkDate(record.ageCheckedAt);
  if (checkedAt === null || checkedAt > nowValue) return false;
  const expiresAt =
    checkDate(record.ageExpiresAt) ?? checkedAt + TRUST_PASSPORT_EXPIRY_DAYS.adultStatus * DAY_MS;
  return expiresAt > nowValue;
}

export const PROFILE_REVIEW_DAYS = 30;
export const PROFILE_REVIEW_SOON_DAYS = 7;

export type ProfileFreshnessState = "fresh" | "due_soon" | "stale" | "unknown";
export type ProfileQualityBand = "strong" | "good" | "needs_review" | "critical";
export type ProfileQualityComponentKey =
  | "photos_cover"
  | "completeness"
  | "cities"
  | "languages"
  | "availability"
  | "verification_freshness"
  | "trust_video"
  | "conflicts"
  | "photo_duplicates";

export type ProfileQualityInput = {
  photoCount: number;
  hasCover: boolean;
  name?: string | null;
  shortIntro?: string | null;
  bio?: string | null;
  details?: readonly { label?: string | null; value?: string | null }[] | null;
  cities?: readonly string[] | null;
  languages?: readonly string[] | null;
  availability: "available" | "limited" | "unavailable" | string | null | undefined;
  updatedAt?: string | null;
  now?: Date | string | number;
  trustStatus: "verified" | "partial" | "pending" | "expired" | "revoked" | "unverified";
  trustValidUntil?: string | null;
  verificationExpiresAt?: string | null;
  videoStatus?: "confirmed" | "approved" | "pending" | "expired" | "revoked" | "unavailable";
  videoCheckedAt?: string | null;
  videoExpiresAt?: string | null;
  photoCheckedAt?: string | null;
  conflictCount?: number;
  photoDuplicateCount?: number;
};

export type ProfileQualityComponent = {
  key: ProfileQualityComponentKey;
  label: string;
  score: number;
  maxScore: number;
  state: "good" | "partial" | "missing" | "stale" | "conflict";
  reason: string;
  action: string;
};

export type ProfileQualityAssessment = {
  score: number;
  band: ProfileQualityBand;
  freshnessState: ProfileFreshnessState;
  nextReviewAt: string | null;
  components: ProfileQualityComponent[];
};

const DAY_MS = 86_400_000;

function qualityDate(value: Date | string | number | null | undefined): number | null {
  if (value == null) return null;
  const result = value instanceof Date ? value.getTime() : new Date(value).getTime();
  return Number.isFinite(result) ? result : null;
}

function uniqueNonEmpty(values: readonly string[] | null | undefined): string[] {
  return [...new Set((values ?? []).map((value) => value.trim()).filter(Boolean))];
}

function qualityComponent(
  key: ProfileQualityComponentKey,
  label: string,
  score: number,
  maxScore: number,
  state: ProfileQualityComponent["state"],
  reason: string,
  action: string,
): ProfileQualityComponent {
  return { key, label, score, maxScore, state, reason, action };
}

function freshnessState(nextReviewAt: number | null, now: number): ProfileFreshnessState {
  if (nextReviewAt === null) return "unknown";
  if (nextReviewAt <= now) return "stale";
  if (nextReviewAt <= now + PROFILE_REVIEW_SOON_DAYS * DAY_MS) return "due_soon";
  return "fresh";
}

/**
 * Calculate the internal, explainable profile-quality projection. This is an
 * admin signal only: callers must not add `score`, component reasons, or
 * review dates to a public profile response.
 */
export function calculateProfileQuality(input: ProfileQualityInput): ProfileQualityAssessment {
  const now = qualityDate(input.now) ?? Date.now();
  const photoCount = Math.max(0, Math.floor(input.photoCount));
  const cities = uniqueNonEmpty(input.cities);
  const languages = uniqueNonEmpty(input.languages);
  const conflicts =
    input.conflictCount === undefined ? null : Math.max(0, Math.floor(input.conflictCount));
  const photoDuplicates =
    input.photoDuplicateCount === undefined
      ? null
      : Math.max(0, Math.floor(input.photoDuplicateCount));
  const hasDetails = (input.details ?? []).some((detail) =>
    Boolean(detail.label?.trim() && detail.value?.trim()),
  );
  const completeFields = [
    Boolean(input.name?.trim()),
    Boolean(input.shortIntro?.trim() && input.bio?.trim()),
    cities.length > 0,
    languages.length > 0,
    hasDetails,
  ].filter(Boolean).length;

  const photoScore = (input.hasCover ? 8 : 0) + (photoCount >= 2 ? 7 : photoCount === 1 ? 3 : 0);
  const citiesScore = cities.length >= 2 ? 10 : cities.length === 1 ? 6 : 0;
  const languagesScore = languages.length >= 2 ? 10 : languages.length === 1 ? 6 : 0;
  const availabilityScore =
    input.availability === "available" ? 10 : input.availability === "limited" ? 6 : 0;

  // A future expiry is not enough on its own: a revoked, expired, pending or
  // otherwise unverified passport must never keep a profile looking fresh.
  // Trust status is the aggregate decision that can invalidate otherwise
  // well-formed source dates.
  const trustCanContributeToFreshness =
    input.trustStatus === "verified" || input.trustStatus === "partial";
  const trustNeedsReview =
    input.trustStatus === "pending" ||
    input.trustStatus === "expired" ||
    input.trustStatus === "revoked";
  const verificationExpiry = trustCanContributeToFreshness
    ? (qualityDate(input.verificationExpiresAt) ?? qualityDate(input.trustValidUntil))
    : null;
  const verificationDays = verificationExpiry === null ? null : (verificationExpiry - now) / DAY_MS;
  const verificationScore =
    verificationDays === null
      ? 0
      : verificationDays <= 0
        ? 0
        : verificationDays <= PROFILE_REVIEW_SOON_DAYS
          ? 5
          : verificationDays <= PROFILE_REVIEW_DAYS
            ? 10
            : 15;
  const trustScore =
    input.trustStatus === "verified"
      ? 6
      : input.trustStatus === "partial"
        ? 3
        : input.trustStatus === "pending"
          ? 2
          : 0;
  const videoScore =
    input.videoStatus === "confirmed" || input.videoStatus === "approved"
      ? 4
      : input.videoStatus === "pending"
        ? 1
        : 0;

  const updatedReview = qualityDate(input.updatedAt);
  const photoChecked = qualityDate(input.photoCheckedAt);
  const reviewDates = [
    updatedReview === null ? null : updatedReview + PROFILE_REVIEW_DAYS * DAY_MS,
    trustNeedsReview ? now : trustCanContributeToFreshness ? verificationExpiry : null,
    qualityDate(input.videoExpiresAt),
    photoChecked === null ? null : photoChecked + PROFILE_REVIEW_DAYS * DAY_MS,
  ].filter((value): value is number => value !== null);
  const nextReviewAt = reviewDates.length ? Math.min(...reviewDates) : null;
  const freshness = freshnessState(nextReviewAt, now);

  const components = [
    qualityComponent(
      "photos_cover",
      "Фото и обложка",
      photoScore,
      15,
      photoScore === 15 ? "good" : photoScore > 0 ? "partial" : "missing",
      photoCount === 0
        ? "Нет фото"
        : input.hasCover
          ? `${photoCount} фото, обложка есть`
          : `${photoCount} фото без обложки`,
      photoCount === 0
        ? "Добавить фото и выбрать обложку"
        : input.hasCover
          ? "Готово"
          : "Выбрать обложку",
    ),
    qualityComponent(
      "completeness",
      "Заполненность",
      completeFields * 4,
      20,
      completeFields === 5 ? "good" : completeFields > 0 ? "partial" : "missing",
      `${completeFields}/5 обязательных полей заполнено`,
      completeFields === 5 ? "Готово" : "Заполнить имя, описание, города и языки",
    ),
    qualityComponent(
      "cities",
      "Города",
      citiesScore,
      10,
      citiesScore === 10 ? "good" : citiesScore > 0 ? "partial" : "missing",
      cities.length
        ? `${cities.length} город${cities.length === 1 ? "" : "а"}`
        : "Города не указаны",
      cities.length >= 2 ? "Готово" : "Добавить второй город или подтвердить охват",
    ),
    qualityComponent(
      "languages",
      "Языки",
      languagesScore,
      10,
      languagesScore === 10 ? "good" : languagesScore > 0 ? "partial" : "missing",
      languages.length
        ? `${languages.length} язык${languages.length === 1 ? "" : "а"}`
        : "Языки не указаны",
      languages.length >= 2 ? "Готово" : "Добавить второй язык или проверить список",
    ),
    qualityComponent(
      "availability",
      "Доступность",
      availabilityScore,
      10,
      availabilityScore === 10 ? "good" : availabilityScore > 0 ? "partial" : "missing",
      input.availability === "available"
        ? "Доступность отмечена"
        : input.availability === "limited"
          ? "Доступность ограничена"
          : "Доступность не подтверждена",
      input.availability === "available" ? "Готово" : "Проверить календарь и обновить статус",
    ),
    qualityComponent(
      "verification_freshness",
      "Свежесть проверки",
      verificationScore,
      15,
      verificationScore >= 15 ? "good" : verificationScore > 0 ? "stale" : "missing",
      verificationDays === null
        ? "Срок проверки неизвестен"
        : verificationDays <= 0
          ? "Проверка истекла"
          : `Проверка действует ещё ${Math.ceil(verificationDays)} дн.`,
      verificationScore >= 15 ? "Готово" : "Запланировать повторную проверку",
    ),
    qualityComponent(
      "trust_video",
      "Доверие и видео",
      trustScore + videoScore,
      10,
      trustScore + videoScore >= 10 ? "good" : trustScore + videoScore > 0 ? "partial" : "missing",
      `Trust: ${input.trustStatus}; видео: ${input.videoStatus ?? "нет данных"}`,
      trustScore + videoScore >= 10 ? "Готово" : "Подтвердить trust и свежую видеопроверку",
    ),
    qualityComponent(
      "conflicts",
      "Конфликты",
      conflicts === 0 ? 5 : 0,
      5,
      conflicts === null ? "missing" : conflicts === 0 ? "good" : "conflict",
      conflicts === null
        ? "Данные о конфликтах недоступны"
        : conflicts === 0
          ? "Открытых конфликтов нет"
          : `${conflicts} открытых конфликт${conflicts === 1 ? "" : "а"}`,
      conflicts === null
        ? "Загрузить актуальную очередь жалоб"
        : conflicts === 0
          ? "Готово"
          : "Разобрать жалобы и противоречия",
    ),
    qualityComponent(
      "photo_duplicates",
      "Дубликаты фото",
      photoDuplicates === 0 ? 5 : 0,
      5,
      photoDuplicates === null ? "missing" : photoDuplicates === 0 ? "good" : "conflict",
      photoDuplicates === null
        ? "Данные о совпадениях фото недоступны"
        : photoDuplicates === 0
          ? "Совпадений фото нет"
          : `${photoDuplicates} совпадений фото`,
      photoDuplicates === null
        ? "Запустить проверку отпечатков фото"
        : photoDuplicates === 0
          ? "Готово"
          : "Открыть очередь совпадений фото",
    ),
  ];
  const score = Math.max(
    0,
    Math.min(
      100,
      components.reduce((total, component) => total + component.score, 0),
    ),
  );
  const band: ProfileQualityBand =
    score >= 85 ? "strong" : score >= 70 ? "good" : score >= 50 ? "needs_review" : "critical";

  return {
    score,
    band,
    freshnessState: freshness,
    nextReviewAt: nextReviewAt === null ? null : new Date(nextReviewAt).toISOString(),
    components,
  };
}

/**
 * What a guest sees under "profile checks": the latest approved video check,
 * whether a manager confirmed the age by a document, and whether the photos
 * passed the uniqueness check. Extras: a failing table shows no checks rather
 * than breaking the catalogue.
 */
export async function loadProfileChecks(ids: string[]): Promise<Map<string, ProfileChecks>> {
  const out = new Map<string, ProfileChecks>();
  if (!ids.length) return out;
  const now = Date.now();
  const [video, compliance, unique] = await Promise.all([
    lastVideoChecks(ids).catch((e) => {
      console.error("[checks] video checks failed:", e);
      return new Map<string, string>();
    }),
    complianceFor(ids).catch((e) => {
      console.error("[checks] compliance failed:", e);
      return new Map();
    }),
    photoTrustFor(ids).catch((e) => {
      console.error("[checks] photo uniqueness failed:", e);
      return new Map();
    }),
  ]);
  for (const id of ids) {
    const videoAt = video.get(id) ?? null;
    const age = isAgeCheckCurrent(compliance.get(id), now);
    const photoTrust = unique.get(id);
    const photosUnique = photoTrust?.status === "clear";
    if (videoAt || age || photosUnique) {
      out.set(id, {
        videoAt,
        age,
        photosUnique,
        photosCheckedAt: photosUnique ? photoTrust.checkedAt : null,
      });
    }
  }
  return out;
}
