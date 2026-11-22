import { daysSince } from "./freshness";
import type { ProfileChecks } from "./profiles";

// Profile checks a guest sees (see src/server/profile-checks.ts). Shared by the
// profile page and the catalogue cards; no server imports.

/** A video check older than this no longer counts as recent (VIDEO_FRESH_DAYS). */
export const VIDEO_FRESH_DAYS = 30;

export type CheckLocale = "ru" | "en" | "ar";

const COPY = {
  ru: {
    title: "Проверка анкеты",
    videoToday: "Видеопроверка сегодня",
    videoDays: (d: number) => `Видеопроверка ${d} ${plural(d, "день", "дня", "дней")} назад`,
    videoOld: "Видеопроверка более месяца назад",
    age: "Возраст 18+ подтверждён по документу",
    photos: "Фото проверены: копий в других анкетах нет",
    photosToday: "Фото проверены сегодня",
    photosDays: (d: number) => `Фото проверены ${d} ${plural(d, "день", "дня", "дней")} назад`,
    photosOld: "Проверка фото была более месяца назад",
    card: "видео",
    photosCard: "фото",
    cm: "см",
  },
  en: {
    title: "Profile checks",
    videoToday: "Video check today",
    videoDays: (d: number) => `Video check ${d} day${d === 1 ? "" : "s"} ago`,
    videoOld: "Video check over a month ago",
    age: "Age 18+ confirmed by a document",
    photos: "Photos checked: no copies in other profiles",
    photosToday: "Photos checked today",
    photosDays: (d: number) => `Photos checked ${d} day${d === 1 ? "" : "s"} ago`,
    photosOld: "Photo check was over a month ago",
    card: "video",
    photosCard: "photos",
    cm: "cm",
  },
  ar: {
    title: "فحص الملف",
    videoToday: "تحقق بالفيديو اليوم",
    videoDays: (d: number) => `تحقق بالفيديو قبل ${d} يومًا`,
    videoOld: "تحقق بالفيديو قبل أكثر من شهر",
    age: "تم تأكيد العمر 18+ بمستند",
    photos: "الصور مفحوصة: لا نسخ منها في ملفات أخرى",
    photosToday: "تم فحص الصور اليوم",
    photosDays: (d: number) => `تم فحص الصور قبل ${d} يومًا`,
    photosOld: "تم فحص الصور قبل أكثر من شهر",
    card: "فيديو",
    photosCard: "صور",
    cm: "سم",
  },
};

function plural(n: number, one: string, few: string, many: string): string {
  const d = n % 10;
  const h = n % 100;
  if (d === 1 && h !== 11) return one;
  if (d >= 2 && d <= 4 && (h < 12 || h > 14)) return few;
  return many;
}

export const checksCopy = (locale: string) =>
  COPY[(locale as CheckLocale) in COPY ? (locale as CheckLocale) : "en"];

/** The video check is recent enough to show as current. */
export function videoFresh(videoAt: string | null | undefined, now = Date.now()): boolean {
  const d = daysSince(videoAt, now);
  return d !== null && d <= VIDEO_FRESH_DAYS;
}

export type CheckLine = { kind: "video" | "age" | "photos"; text: string; faded: boolean };

/** The lines of the "Profile checks" block, strongest first. */
export function checkLines(
  checks: ProfileChecks | undefined,
  locale: string,
  now = Date.now(),
): CheckLine[] {
  if (!checks) return [];
  const c = checksCopy(locale);
  const lines: CheckLine[] = [];
  const d = daysSince(checks.videoAt, now);
  if (d !== null) {
    lines.push({
      kind: "video",
      text: d === 0 ? c.videoToday : d <= VIDEO_FRESH_DAYS ? c.videoDays(d) : c.videoOld,
      faded: d > VIDEO_FRESH_DAYS,
    });
  }
  if (checks.age) lines.push({ kind: "age", text: c.age, faded: false });
  if (checks.photosUnique) {
    const photoDays = daysSince(checks.photosCheckedAt, now);
    lines.push({
      kind: "photos",
      text:
        photoDays === null
          ? c.photos
          : photoDays === 0
            ? c.photosToday
            : photoDays <= VIDEO_FRESH_DAYS
              ? c.photosDays(photoDays)
              : c.photosOld,
      faded: photoDays !== null && photoDays > VIDEO_FRESH_DAYS,
    });
  }
  return lines;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

/** Real (database) profiles get the live Trust Passport, which already lists
 *  every check; the short "profile checks" block is only for the rest. */
export const hasLivePassport = (profileId: string) => UUID.test(profileId);
