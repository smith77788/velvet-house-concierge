// Owner-managed geography: helpers shared by the admin form (live preview)
// and the server (validation). Only the Russian name and the country are
// required; everything else is derived and can be corrected later.
import { z } from "zod";
import {
  CITIES,
  COUNTRIES,
  DEFAULT_CITY_IMAGE,
  isBuiltinCity,
  isBuiltinCountry,
  type City,
  type CountryNames,
  type GeographyExtra,
} from "./cities";

const RU_LATIN: Record<string, string> = {
  а: "a",
  б: "b",
  в: "v",
  г: "g",
  д: "d",
  е: "e",
  ё: "e",
  ж: "zh",
  з: "z",
  и: "i",
  й: "y",
  к: "k",
  л: "l",
  м: "m",
  н: "n",
  о: "o",
  п: "p",
  р: "r",
  с: "s",
  т: "t",
  у: "u",
  ф: "f",
  х: "kh",
  ц: "ts",
  ч: "ch",
  ш: "sh",
  щ: "shch",
  ъ: "",
  ы: "y",
  ь: "",
  э: "e",
  ю: "yu",
  я: "ya",
};

/** "Санкт-Петербург" → "Sankt-Peterburg". Latin input is kept as is. */
export function transliterate(text: string): string {
  let out = "";
  for (const ch of text) {
    const lower = ch.toLowerCase();
    const latin = RU_LATIN[lower];
    if (latin === undefined) out += ch;
    else out += ch === lower ? latin : latin.charAt(0).toUpperCase() + latin.slice(1);
  }
  return out;
}

/** URL part of a city page: "Нячанг" → "nyachang". */
export function slugify(text: string): string {
  return transliterate(text)
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48);
}

/** Two-letter code for a new country, unique among `taken`: "Турция"/"Turkey" → "TU". */
export function countryCode(name: string, taken: Iterable<string>): string {
  const used = new Set(taken);
  const letters =
    transliterate(name)
      .toUpperCase()
      .replace(/[^A-Z]/g, "") || "X";
  for (let i = 1; i < letters.length; i++) {
    const code = letters[0] + letters[i];
    if (!used.has(code)) return code;
  }
  for (let n = 1; n < 1000; n++) {
    const code = `${letters[0]}${n}`;
    if (!used.has(code)) return code;
  }
  return `C${Date.now()}`;
}

/**
 * "в Стамбуле", "в Праге", "в Казани" — the usual locative of a one-word city
 * name. Indeclinable or multi-word names keep their form; the owner can
 * correct any of them in the city's settings.
 */
export function defaultRuIn(ru: string): string {
  const name = ru.trim();
  if (!/^[А-ЯЁ][а-яё]+$/.test(name)) return `в городе ${name}`;
  let form = name;
  if (/ия$/.test(name)) form = name.slice(0, -1) + "и";
  else if (/[ая]$/.test(name)) form = name.slice(0, -1) + "е";
  else if (/ь$/.test(name)) form = name.slice(0, -1) + "и";
  else if (/й$/.test(name)) form = name.slice(0, -1) + "е";
  else if (/[бвгджзклмнпрстфхцчшщ]$/.test(name)) form = name + "е";
  return `в ${form}`;
}

export type CityDraft = {
  ru: string;
  en?: string;
  ar?: string;
  ruIn?: string;
  country: string;
  timezone?: string;
  introRu?: string;
  introEn?: string;
  slug?: string;
};

/** A complete city from the few fields the owner filled in. */
export function cityFromDraft(d: CityDraft): City {
  const ru = d.ru.trim();
  const en = d.en?.trim() || transliterate(ru);
  const ruIn = d.ruIn?.trim() || defaultRuIn(ru);
  return {
    slug: d.slug?.trim() || slugify(en || ru),
    ru,
    en,
    ar: d.ar?.trim() || en,
    country: d.country,
    ruIn,
    timezone: d.timezone?.trim() ?? "",
    introRu:
      d.introRu?.trim() ||
      `Сопровождение ${ruIn} — ужины, деловые встречи и поездки с безупречным тоном и полной приватностью.`,
    introEn:
      d.introEn?.trim() ||
      `Companionship in ${en} — dinners, business meetings and travel with impeccable manners and full discretion.`,
    introAr: `مرافقة في ${en} — عشاء واجتماعات عمل وسفر بأسلوب رفيع وخصوصية تامة.`,
  };
}

const NAME = z.string().trim().min(1).max(80);
const OPTIONAL = z.string().trim().max(80).optional().default("");

export const countryNamesSchema = z.object({
  code: z
    .string()
    .trim()
    .regex(/^[A-Z][A-Z0-9]{1,3}$/),
  ru: NAME,
  en: NAME,
  ar: NAME,
}) satisfies z.ZodType<CountryNames & { code: string }>;

export const citySchema = z.object({
  slug: z
    .string()
    .trim()
    .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/)
    .max(48),
  ru: NAME,
  en: NAME,
  ar: NAME,
  country: z.string().trim().min(2).max(4),
  ruIn: NAME,
  timezone: OPTIONAL,
  introRu: z.string().trim().min(1).max(600),
  introEn: z.string().trim().min(1).max(600),
  introAr: z.string().trim().min(1).max(600),
}) satisfies z.ZodType<City, unknown>;

/** A city cover: a photo stored on this server (/uploads/<name>) or an https URL. */
export const cityCoverSchema = z
  .string()
  .trim()
  .max(500)
  .regex(/^(\/uploads\/[A-Za-z0-9][A-Za-z0-9._-]*|https:\/\/\S+)$/);

export const geographySchema = z.object({
  countries: z.array(countryNamesSchema).max(100).default([]),
  cities: z.array(citySchema).max(500).default([]),
  // A broken entry drops only itself, never the owner's whole geography.
  covers: z
    .record(z.string(), z.unknown())
    .default({})
    .transform((raw) => {
      const out: Record<string, string> = {};
      for (const [slug, url] of Object.entries(raw)) {
        const ok = cityCoverSchema.safeParse(url);
        if (ok.success && /^[a-z0-9-]{1,48}$/.test(slug)) out[slug] = ok.data;
      }
      return out;
    }),
});

/** Stored value → extra geography. Broken data never takes the site down. */
export function parseGeography(raw: string | undefined | null): GeographyExtra {
  if (!raw) return { countries: [], cities: [], covers: {} };
  try {
    const parsed = geographySchema.safeParse(JSON.parse(raw));
    return parsed.success ? parsed.data : { countries: [], cities: [], covers: {} };
  } catch {
    return { countries: [], cities: [], covers: {} };
  }
}

/** Countries with their cities for the admin list (built-in included). */
export function geographyGroups(): Array<{
  code: string;
  ru: string;
  builtin: boolean;
  cities: Array<{ slug: string; ru: string; builtin: boolean; image: string }>;
}> {
  return Object.entries(COUNTRIES).map(([code, c]) => ({
    code,
    ru: c.ru,
    builtin: isBuiltinCountry(code),
    cities: CITIES.filter((x) => x.country === code).map((x) => ({
      slug: x.slug,
      ru: x.ru,
      builtin: isBuiltinCity(x.slug),
      image: x.image || DEFAULT_CITY_IMAGE,
    })),
  }));
}
