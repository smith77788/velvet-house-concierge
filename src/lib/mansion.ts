import type { ProfileRow } from "./profiles";

// «Особняк»: the catalogue as a place, not a list. The guest opens a gate with
// their own key (Telegram's Face ID / fingerprint, or holding the key), then
// stands in a hall that lives by the clock of their city, looks around by
// tilting the phone, and walks through doors — one door per profile. The hall
// remembers the doors they opened and puts their own taste first.
//
// This file is the pure part: time of day, greeting, door order, tilt maths
// and the memory of opened doors. Nothing here leaves the guest's device.

export type MansionLang = "ru" | "en" | "ar";
export type TimePhase = "dawn" | "day" | "evening" | "night";

export const mansionLang = (locale: string | null | undefined): MansionLang =>
  locale === "ru" ? "ru" : locale === "ar" ? "ar" : "en";

/** 05–10 dawn, 10–18 day, 18–22 evening, 22–05 night. */
export function timePhase(hour: number): TimePhase {
  const h = ((Math.floor(hour) % 24) + 24) % 24;
  if (h >= 5 && h < 10) return "dawn";
  if (h >= 10 && h < 18) return "day";
  if (h >= 18 && h < 22) return "evening";
  return "night";
}

/** The night wing (private profiles) shows its doors only at night. */
export const nightWingOpen = (hour: number) => timePhase(hour) === "night";

export const MANSION_TEXT = {
  ru: {
    title: "Особняк",
    entry: "Войти в особняк",
    entryNote: "Каталог как место: вход по вашему ключу, двери вместо карточек",
    gateHint: "Приложите палец к ключу",
    gateHold: "Удерживайте ключ",
    gateBio: "Открыть своим ключом",
    gateOpening: "Ворота открываются…",
    keyOf: (name: string) => (name ? `Ключ · ${name}` : "Личный ключ"),
    bioReason: "Ваш личный ключ от особняка",
    greet: {
      dawn: (n: string) => `Доброе утро${n ? `, ${n}` : ""}. Окна только открыли.`,
      day: (n: string) => `Добрый день${n ? `, ${n}` : ""}. Двери открыты.`,
      evening: (n: string) => `Добрый вечер${n ? `, ${n}` : ""}. Свечи уже зажгли.`,
      night: (n: string) => `Доброй ночи${n ? `, ${n}` : ""}. Ночное крыло открыто только сейчас.`,
    },
    tilt: "Повернитесь с телефоном или наклоните его: зал пойдёт следом",
    drag: "Ведите пальцем, чтобы осмотреться",
    visited: "Вы уже здесь были",
    sealed: "Закрытый зал",
    nightWing: "Ночное крыло",
    nightClosed: "Ночное крыло открывается в 22:00",
    leave: "Выйти",
    empty: "Двери скоро откроются: залы готовят.",
    toCatalogue: "Обычный каталог",
    gallery: "Галерея новых",
    galleryNote: "Новые анкеты, первыми",
    galleryLocked: (need: number) =>
      need > 0 ? `Откроется на статусе Gold · осталось ${need}` : "Откроется на статусе Gold",
    cabinet: "Чёрный кабинет",
    cabinetNote: "Ваш личный менеджер",
    cabinetLocked: "Только для статуса Black",
    status: (name: string) => `Ваш статус: ${name}`,
  },
  en: {
    title: "The Mansion",
    entry: "Enter the mansion",
    entryNote: "The catalogue as a place: your own key, doors instead of cards",
    gateHint: "Touch the key",
    gateHold: "Keep holding the key",
    gateBio: "Open with your key",
    gateOpening: "The gates are opening…",
    keyOf: (name: string) => (name ? `Key · ${name}` : "Your key"),
    bioReason: "Your personal key to the mansion",
    greet: {
      dawn: (n: string) => `Good morning${n ? `, ${n}` : ""}. The windows have just been opened.`,
      day: (n: string) => `Good afternoon${n ? `, ${n}` : ""}. The doors are open.`,
      evening: (n: string) => `Good evening${n ? `, ${n}` : ""}. The candles are lit.`,
      night: (n: string) => `Good night${n ? `, ${n}` : ""}. The night wing is open only now.`,
    },
    tilt: "Turn with your phone or tilt it: the hall follows",
    drag: "Drag to look around",
    visited: "You've been here",
    sealed: "Private room",
    nightWing: "Night wing",
    nightClosed: "The night wing opens at 10 pm",
    leave: "Leave",
    empty: "The doors will open soon: the rooms are being prepared.",
    toCatalogue: "Plain catalogue",
    gallery: "Gallery of the new",
    galleryNote: "New profiles, first",
    galleryLocked: (need: number) =>
      need > 0 ? `Opens at Gold status · ${need} to go` : "Opens at Gold status",
    cabinet: "The black study",
    cabinetNote: "Your personal manager",
    cabinetLocked: "Black status only",
    status: (name: string) => `Your status: ${name}`,
  },
  ar: {
    title: "القصر",
    entry: "ادخل القصر",
    entryNote: "الكتالوج كمكان: مفتاحك الخاص وأبواب بدل البطاقات",
    gateHint: "ضع إصبعك على المفتاح",
    gateHold: "استمر في الضغط على المفتاح",
    gateBio: "افتح بمفتاحك",
    gateOpening: "البوابة تُفتح…",
    keyOf: (name: string) => (name ? `مفتاح · ${name}` : "مفتاحك الخاص"),
    bioReason: "مفتاحك الخاص للقصر",
    greet: {
      dawn: (n: string) => `صباح الخير${n ? ` يا ${n}` : ""}. فُتحت النوافذ للتو.`,
      day: (n: string) => `نهارك سعيد${n ? ` يا ${n}` : ""}. الأبواب مفتوحة.`,
      evening: (n: string) => `مساء الخير${n ? ` يا ${n}` : ""}. أُشعلت الشموع.`,
      night: (n: string) => `ليلة سعيدة${n ? ` يا ${n}` : ""}. الجناح الليلي مفتوح الآن فقط.`,
    },
    tilt: "استدر بهاتفك أو أمِله: القاعة تتبعك",
    drag: "اسحب بإصبعك لتتجول بنظرك",
    visited: "زرت هذا المكان",
    sealed: "قاعة خاصة",
    nightWing: "الجناح الليلي",
    nightClosed: "يُفتح الجناح الليلي في العاشرة مساءً",
    leave: "خروج",
    empty: "ستُفتح الأبواب قريبًا: القاعات قيد التحضير.",
    toCatalogue: "الكتالوج العادي",
    gallery: "معرض الجديد",
    galleryNote: "الملفات الجديدة أولًا",
    galleryLocked: (need: number) =>
      need > 0 ? `يُفتح بمستوى Gold · متبقٍ ${need}` : "يُفتح بمستوى Gold",
    cabinet: "المكتب الأسود",
    cabinetNote: "مديرك الشخصي",
    cabinetLocked: "لمستوى Black فقط",
    status: (name: string) => `مستواك: ${name}`,
  },
} as const;

export type Door = {
  profile: ProfileRow;
  visited: boolean;
  favorite: boolean;
  /** A private (closed catalogue) profile: part of the night wing. */
  night: boolean;
};

export const MAX_DOORS = 14;

/**
 * Doors in the hall: the guest's favourites first, then the order they were
 * given (already ranked by taste and city), then doors they opened before.
 * Private profiles stand in the night wing and show only at night.
 */
export function arrangeDoors(
  ranked: ProfileRow[],
  opts: { visited: readonly string[]; favorites: readonly string[]; hour: number },
): { hall: Door[]; nightWing: Door[]; all: Door[] } {
  const visited = new Set(opts.visited);
  const favorites = new Set(opts.favorites);
  const doors = ranked.map((profile, i) => ({
    door: {
      profile,
      visited: visited.has(profile.id),
      favorite: favorites.has(profile.id),
      night: !!profile.closed,
    },
    i,
  }));
  const weight = (d: Door) => (d.favorite ? 0 : d.visited ? 2 : 1);
  const sorted = doors
    .sort((a, b) => weight(a.door) - weight(b.door) || a.i - b.i)
    .map((x) => x.door);
  const publicDoors = sorted.filter((d) => !d.night);
  return {
    all: publicDoors,
    hall: publicDoors.slice(0, MAX_DOORS),
    nightWing: nightWingOpen(opts.hour) ? sorted.filter((d) => d.night).slice(0, MAX_DOORS) : [],
  };
}

/**
 * Parallax shift of a layer, in pixels, from the phone's tilt relative to how
 * it was held when the hall opened. `depth` 0 = far wall, 1 = nearest layer.
 * Angles in degrees; the result is clamped so a phone held flat or upside
 * down never throws the scene off screen.
 */
export function tiltShift(
  tilt: { beta: number; gamma: number },
  base: { beta: number; gamma: number },
  depth: number,
  maxPx = 28,
): { x: number; y: number } {
  const clamp = (v: number) => Math.max(-1, Math.min(1, v));
  const nx = clamp((tilt.gamma - base.gamma) / 30);
  const ny = clamp((tilt.beta - base.beta) / 30);
  const k = maxPx * Math.max(0, Math.min(1, depth));
  return { x: Math.round(-nx * k * 10) / 10, y: Math.round(-ny * k * 10) / 10 };
}

// ---------- memory of opened doors (this device only) ----------

const VISITED_KEY = "mansion:visited";
export const VISITED_MAX = 60;

/** Most recent first, without repeats, bounded. */
export function rememberVisit(list: readonly string[], id: string): string[] {
  return [id, ...list.filter((x) => x !== id)].slice(0, VISITED_MAX);
}

export function readVisited(): string[] {
  try {
    const raw = window.localStorage.getItem(VISITED_KEY);
    const parsed: unknown = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed)
      ? parsed.filter((x): x is string => typeof x === "string").slice(0, VISITED_MAX)
      : [];
  } catch {
    return [];
  }
}

export function saveVisit(id: string): void {
  try {
    window.localStorage.setItem(VISITED_KEY, JSON.stringify(rememberVisit(readVisited(), id)));
  } catch {
    /* private mode or blocked storage: the hall simply won't remember */
  }
}

// ---------- wings by guest status ----------

export type GuestLevel = "guest" | "silver" | "gold" | "black";

/** Gold and Black see new profiles first; only Black has the study. */
export function wingAccess(level: GuestLevel | null): { gallery: boolean; cabinet: boolean } {
  return {
    gallery: level === "gold" || level === "black",
    cabinet: level === "black",
  };
}

/** Profiles added or refreshed within this many days fill the gallery. */
export const FRESH_DAYS = 14;

/** Public profiles updated within FRESH_DAYS, newest first. */
export function freshDoors(doors: Door[], now = Date.now()): Door[] {
  const since = now - FRESH_DAYS * 86_400_000;
  const at = (d: Door) => Date.parse(d.profile.updatedAt ?? "") || 0;
  return doors
    .filter((d) => at(d) >= since)
    .sort((a, b) => at(b) - at(a))
    .slice(0, MAX_DOORS);
}
