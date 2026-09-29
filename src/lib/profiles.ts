import { CITIES, type Availability } from "./cities";

// Profiles data layer.
//
// These are DEMO PLACEHOLDER profiles: neutral names, no real photos, generic
// descriptions. Nothing here is a real person or a factual claim — the owner
// replaces this list (or wires a backend) with real, owner-provided data.
// Photos intentionally absent → the UI shows an elegant monogram placeholder.

export type ProfileRow = {
  id: string;
  name: string;
  age: number;
  /** city slug — see lib/cities.ts */
  citySlug: string;
  languages: string[];
  interests: string[];
  shortIntro: string;
  bio: string;
  heightCm: number | null;
  availability: Availability;
  travelAvailable: boolean;
  featured: boolean;
  /** owner-provided image URL; null → monogram placeholder */
  heroImageUrl: string | null;
  gallery: string[];
};

const mk = (
  p: Partial<ProfileRow> & Pick<ProfileRow, "id" | "name" | "age" | "citySlug">,
): ProfileRow => ({
  languages: ["Русский", "Английский"],
  interests: [],
  shortIntro: "",
  bio: "",
  heightCm: null,
  availability: "available",
  travelAvailable: true,
  featured: false,
  heroImageUrl: null,
  gallery: [],
  ...p,
});

// Placeholder catalogue — replace with owner-provided profiles.
export const PROFILES: ProfileRow[] = [
  mk({
    id: "p1",
    name: "Алиса",
    age: 24,
    citySlug: "moscow",
    featured: true,
    languages: ["Русский", "Английский", "Французский"],
    interests: ["Искусство", "Гастрономия", "Путешествия"],
    shortIntro: "Утончённая спутница для светских вечеров и деловых встреч.",
    bio: "Демонстрационное описание анкеты. Реальный текст, фотографии и детали добавляет владелец агентства.",
    heightCm: 175,
  }),
  mk({
    id: "p2",
    name: "Виктория",
    age: 27,
    citySlug: "moscow",
    featured: true,
    languages: ["Русский", "Английский", "Итальянский"],
    interests: ["Мода", "Театр", "Вина"],
    shortIntro: "Элегантность и безупречные манеры для любого формата.",
    bio: "Демонстрационное описание анкеты. Реальные данные предоставляет владелец.",
    heightCm: 170,
  }),
  mk({
    id: "p3",
    name: "София",
    age: 23,
    citySlug: "saint-petersburg",
    featured: true,
    languages: ["Русский", "Английский"],
    interests: ["Классическая музыка", "Литература", "Балет"],
    shortIntro: "Спутница с петербургской эстетикой и лёгкостью в общении.",
    bio: "Демонстрационное описание анкеты. Реальные данные предоставляет владелец.",
    heightCm: 168,
  }),
  mk({
    id: "p4",
    name: "Милана",
    age: 25,
    citySlug: "saint-petersburg",
    languages: ["Русский", "Английский", "Испанский"],
    interests: ["Фотография", "Яхтинг", "Кухни мира"],
    shortIntro: "Живой ум и вкус к деталям.",
    bio: "Демонстрационное описание анкеты. Реальные данные предоставляет владелец.",
    availability: "limited",
    heightCm: 172,
  }),
  mk({
    id: "p5",
    name: "Даниэла",
    age: 26,
    citySlug: "dubai",
    featured: true,
    languages: ["Русский", "Английский", "Арабский"],
    interests: ["Курорты", "Fine dining", "Автомобили"],
    shortIntro: "Международный опыт и безупречный сервис в Дубае.",
    bio: "Демонстрационное описание анкеты. Реальные данные предоставляет владелец.",
    heightCm: 176,
  }),
  mk({
    id: "p6",
    name: "Эмили",
    age: 24,
    citySlug: "dubai",
    languages: ["Английский", "Русский"],
    interests: ["Мода", "Путешествия", "Спорт"],
    shortIntro: "Лёгкость, стиль и внимание к вашему комфорту.",
    bio: "Демонстрационное описание анкеты. Реальные данные предоставляет владелец.",
    heightCm: 174,
  }),
  mk({
    id: "p7",
    name: "Лея",
    age: 28,
    citySlug: "abu-dhabi",
    languages: ["Английский", "Русский", "Французский"],
    interests: ["Культура", "Гастрономия", "Искусство"],
    shortIntro: "Спокойная роскошь и такт для взыскательных сценариев.",
    bio: "Демонстрационное описание анкеты. Реальные данные предоставляет владелец.",
    availability: "limited",
    heightCm: 171,
  }),
  mk({
    id: "p8",
    name: "Кристина",
    age: 25,
    citySlug: "sochi",
    languages: ["Русский", "Английский"],
    interests: ["Море", "Теннис", "SPA"],
    shortIntro: "Курортное настроение и безупречные манеры.",
    bio: "Демонстрационное описание анкеты. Реальные данные предоставляет владелец.",
    heightCm: 169,
  }),
  mk({
    id: "p9",
    name: "Арина",
    age: 23,
    citySlug: "ekaterinburg",
    languages: ["Русский", "Английский"],
    interests: ["Бизнес-этикет", "Музыка", "Кино"],
    shortIntro: "Уверенная спутница для деловых визитов.",
    bio: "Демонстрационное описание анкеты. Реальные данные предоставляет владелец.",
    heightCm: 173,
  }),
  mk({
    id: "p10",
    name: "Полина",
    age: 26,
    citySlug: "kazan",
    languages: ["Русский", "Английский", "Немецкий"],
    interests: ["Гастрономия", "Архитектура", "Путешествия"],
    shortIntro: "Тепло, вкус и внимание к деталям.",
    bio: "Демонстрационное описание анкеты. Реальные данные предоставляет владелец.",
    heightCm: 170,
  }),
];

export type ProfileFilter = {
  city?: string; // slug or "all"
  language?: string; // exact or "all"
  availability?: string; // status or "all"
  travel?: boolean;
  search?: string;
  featuredOnly?: boolean;
  limit?: number;
};

export function filterProfiles(opts: ProfileFilter = {}): ProfileRow[] {
  let list = [...PROFILES];
  if (opts.city && opts.city !== "all") list = list.filter((p) => p.citySlug === opts.city);
  if (opts.availability && opts.availability !== "all")
    list = list.filter((p) => p.availability === opts.availability);
  if (opts.travel) list = list.filter((p) => p.travelAvailable);
  if (opts.featuredOnly) list = list.filter((p) => p.featured);
  if (opts.language && opts.language !== "all")
    list = list.filter((p) => p.languages.includes(opts.language!));
  if (opts.search) {
    const q = opts.search.trim().toLowerCase();
    list = list.filter((p) => p.name.toLowerCase().includes(q));
  }
  // featured first, then stable order
  list.sort((a, b) => Number(b.featured) - Number(a.featured));
  if (opts.limit) list = list.slice(0, opts.limit);
  return list;
}

export const getProfile = (id: string): ProfileRow | undefined => PROFILES.find((p) => p.id === id);

export const countByCity = (slug: string): number =>
  PROFILES.filter((p) => p.citySlug === slug).length;

export const cityOf = (p: ProfileRow) => CITIES.find((c) => c.slug === p.citySlug);
