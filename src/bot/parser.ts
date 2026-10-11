import { CITIES, LANGUAGES, type Availability } from "@/lib/cities";

// Parse a channel post caption written as a field template into profile data.
//
// Example caption:
//   Имя: Алиса
//   Возраст: 24
//   Город: Москва
//   Рост: 175
//   Языки: Русский, Английский
//   Интересы: Искусство, Гастрономия
//   Статус: свободна
//   Поездки: да
//   Описание: несколько строк текста…

export type ParsedProfile = {
  name: string;
  age: number;
  citySlug: string;
  cityRaw: string;
  languages: string[];
  interests: string[];
  heightCm: number | null;
  availability: Availability;
  travelAvailable: boolean;
  featured: boolean;
  shortIntro: string;
  bio: string;
};

const KEY_ALIASES: Record<string, string> = {
  имя: "name",
  name: "name",
  "имя модели": "name",
  возраст: "age",
  age: "age",
  лет: "age",
  город: "city",
  city: "city",
  рост: "height",
  height: "height",
  языки: "languages",
  язык: "languages",
  languages: "languages",
  интересы: "interests",
  хобби: "interests",
  interests: "interests",
  статус: "availability",
  доступность: "availability",
  availability: "availability",
  поездки: "travel",
  travel: "travel",
  путешествия: "travel",
  топ: "featured",
  featured: "featured",
  тег: "intro",
  слоган: "intro",
  intro: "intro",
  описание: "bio",
  "о себе": "bio",
  bio: "bio",
  about: "bio",
  описание_модели: "bio",
};

const BIO_KEYS = new Set(["описание", "о себе", "bio", "about", "описание модели"]);

function resolveCity(raw: string): { slug: string; raw: string } {
  const v = raw.trim().toLowerCase();
  const found = CITIES.find(
    (c) => c.ru.toLowerCase() === v || c.en.toLowerCase() === v || c.slug === v,
  );
  return { slug: found ? found.slug : v.replace(/\s+/g, "-"), raw: raw.trim() };
}

function resolveAvailability(raw: string): Availability {
  const v = raw.trim().toLowerCase();
  if (/огранич|limited|part/.test(v)) return "limited";
  if (/занят|busy|unavail|нет/.test(v)) return "unavailable";
  return "available";
}

const TRUE_RE = /^(да|yes|true|1|✓|✅|y)$/i;

function splitList(raw: string): string[] {
  return raw
    .split(/[,;/·]+/)
    .map((x) => x.trim())
    .filter(Boolean);
}

// Normalise a language token to the canonical LANGUAGES spelling when possible.
function normLang(x: string): string {
  const v = x.trim().toLowerCase();
  const match = LANGUAGES.find((l) => l.toLowerCase() === v);
  return match ?? x.trim();
}

export function parseProfileCaption(caption: string): { data: ParsedProfile; missing: string[] } {
  const lines = caption.replace(/\r/g, "").split("\n");
  const fields: Record<string, string> = {};
  let bioLines: string[] = [];
  let collectingBio = false;

  for (const line of lines) {
    if (collectingBio) {
      bioLines.push(line);
      continue;
    }
    const m = line.match(/^\s*([A-Za-zА-Яа-яЁё _]+?)\s*[:：]\s*(.*)$/);
    if (!m) {
      // stray line before any key → treat as intro/bio hint later
      if (Object.keys(fields).length === 0 && line.trim()) {
        fields["_lead"] = (fields["_lead"] ? fields["_lead"] + " " : "") + line.trim();
      } else if (bioLines.length || fields.bio) {
        bioLines.push(line);
      }
      continue;
    }
    const rawKey = m[1].trim().toLowerCase();
    const key = KEY_ALIASES[rawKey];
    const value = m[2].trim();
    if (BIO_KEYS.has(rawKey)) {
      fields.bio = value;
      bioLines = value ? [value] : [];
      collectingBio = true;
      continue;
    }
    if (key) fields[key] = value;
  }

  if (bioLines.length) fields.bio = bioLines.join("\n").trim();

  const city = resolveCity(fields.city ?? "");
  const data: ParsedProfile = {
    name: fields.name?.trim() || fields._lead?.trim() || "",
    age: fields.age ? parseInt(fields.age, 10) || 0 : 0,
    citySlug: city.slug,
    cityRaw: city.raw,
    languages: fields.languages ? splitList(fields.languages).map(normLang) : [],
    interests: fields.interests ? splitList(fields.interests) : [],
    heightCm: fields.height ? parseInt(fields.height, 10) || null : null,
    availability: resolveAvailability(fields.availability ?? ""),
    travelAvailable: fields.travel ? TRUE_RE.test(fields.travel.trim()) : true,
    featured: fields.featured ? TRUE_RE.test(fields.featured.trim()) : false,
    shortIntro: fields.intro?.trim() || "",
    bio: fields.bio?.trim() || "",
  };

  const missing: string[] = [];
  if (!data.name) missing.push("Имя");
  if (!fields.city) missing.push("Город");
  if (!data.age) missing.push("Возраст");
  // Never accept a profile that is not clearly an adult (same bounds as the admin panel).
  else if (data.age < 18 || data.age > 99) missing.push("Возраст (от 18 до 99)");

  return { data, missing };
}
