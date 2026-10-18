import { CITIES, LANGUAGES, type Availability, type City } from "./cities";

// One canonical shape for every profile, whatever the source (a forwarded
// channel post, a template caption, a manual entry). The bot preview, the
// Mini App and the site all render from these normalised fields, so two
// profiles always look the same: same name casing, same language order, a
// short intro of the same length, a clean bio with no emoji, contacts or prices.

export type ProfileFields = {
  name: string;
  age: number;
  citySlug: string;
  /** Known secondary cities from the same source; citySlug stays primary. */
  citySlugs?: string[];
  languages: string[];
  interests: string[];
  heightCm: number | null;
  /** Physical attributes imported from heterogeneous source questionnaires. */
  weightKg?: number | null;
  bust?: string;
  measurements?: string;
  /** Safe labelled facts that do not have a dedicated canonical field. */
  details?: ProfileDetail[];
  availability: Availability;
  travelAvailable: boolean;
  featured: boolean;
  shortIntro: string;
  bio: string;
};

export type ProfileDetail = { label: string; value: string };

export const MIN_AGE = 18;
export const LIMITS = {
  name: 30,
  interests: 5,
  interest: 30,
  shortIntro: 140,
  bio: 1200,
  details: 16,
  detailLabel: 40,
  detailValue: 160,
} as const;

function normalizeDetails(list: ProfileDetail[] | undefined): ProfileDetail[] {
  const out: ProfileDetail[] = [];
  for (const item of list ?? []) {
    const label = collapse(stripEmoji(item.label)).slice(0, LIMITS.detailLabel);
    const value = collapse(stripEmoji(item.value)).slice(0, LIMITS.detailValue);
    if (!label || !value) continue;
    if (!out.some((detail) => detail.label.toLocaleLowerCase() === label.toLocaleLowerCase()))
      out.push({ label, value });
    if (out.length >= LIMITS.details) break;
  }
  return out;
}

const EMOJI_RE =
  /\p{Extended_Pictographic}|\p{Regional_Indicator}|\u{FE0F}|\u{200D}|\u{20E3}|[\u{1F3FB}-\u{1F3FF}]/gu;

export function stripEmoji(s: string): string {
  return s.replace(EMOJI_RE, "");
}

function collapse(s: string): string {
  return s.replace(/[ \t\u00A0]+/g, " ").trim();
}

const capFirst = (s: string) => (s ? s[0].toLocaleUpperCase("ru") + s.slice(1) : s);

/** "аННА-мария" → "Анна-Мария". Letters, spaces and hyphens only. */
export function normalizeName(raw: string): string {
  const cleaned = collapse(stripEmoji(raw).replace(/[^\p{L}\s-]/gu, " "));
  return cleaned
    .split(" ")
    .filter(Boolean)
    .slice(0, 2)
    .map((w) =>
      w
        .split("-")
        .map((p) => capFirst(p.toLocaleLowerCase("ru")))
        .join("-"),
    )
    .join(" ")
    .slice(0, LIMITS.name);
}

/** Languages in the canonical LANGUAGES order, de-duplicated. */
export function normalizeLanguages(list: string[]): string[] {
  const known = new Set<string>();
  const extra: string[] = [];
  for (const raw of list) {
    const v = collapse(stripEmoji(raw));
    if (!v) continue;
    const match = LANGUAGES.find((l) => l.toLowerCase() === v.toLowerCase());
    if (match) known.add(match);
    else if (!extra.some((e) => e.toLowerCase() === v.toLowerCase())) extra.push(capFirst(v));
  }
  return [...LANGUAGES.filter((l) => known.has(l)), ...extra];
}

export function normalizeInterests(list: string[]): string[] {
  const out: string[] = [];
  for (const raw of list) {
    const v = capFirst(collapse(stripEmoji(raw)).replace(/[.!]+$/, "")).slice(0, LIMITS.interest);
    if (v && !out.some((o) => o.toLowerCase() === v.toLowerCase())) out.push(v);
    if (out.length >= LIMITS.interests) break;
  }
  return out;
}

/** Clean free text: no emoji, single spaces, paragraphs split by one blank line. */
export function normalizeText(raw: string, max: number): string {
  const paragraphs = stripEmoji(raw)
    .replace(/\r/g, "")
    .split(/\n\s*\n/)
    .map((p) => p.split("\n").map(collapse).filter(Boolean).join(" "))
    .map((p) => capFirst(p.replace(/\s+([,.!?;:])/g, "$1")))
    .filter(Boolean);
  const text = paragraphs.join("\n\n");
  return text.length > max ? truncate(text, max) : text;
}

function truncate(s: string, max: number): string {
  if (s.length <= max) return s;
  const cut = s.slice(0, max - 1);
  const sp = cut.lastIndexOf(" ");
  return (sp > max * 0.6 ? cut.slice(0, sp) : cut).replace(/[\s,.;:—-]+$/, "") + "…";
}

/** First sentence of the bio, or a neutral line built from the facts. */
export function buildShortIntro(p: Pick<ProfileFields, "bio" | "citySlug" | "languages">): string {
  const firstPara = p.bio.split("\n")[0] ?? "";
  const sentence = firstPara.match(/^.+?[.!?…](?=\s|$)/)?.[0] ?? firstPara;
  if (sentence.length >= 20) return truncate(sentence, LIMITS.shortIntro);
  const city = CITIES.find((c) => c.slug === p.citySlug);
  const parts = [city ? `Сопровождение ${city.ruIn}` : "Сопровождение"];
  if (p.languages.length > 1) parts.push(`языки: ${p.languages.join(", ").toLowerCase()}`);
  return parts.join(", ") + ".";
}

export type Normalized = {
  profile: ProfileFields;
  /** Blocking problems: the profile cannot be published until fixed. */
  errors: string[];
  /** Non-blocking notes shown in the preview. */
  warnings: string[];
};

export function normalizeProfile(input: ProfileFields): Normalized {
  const errors: string[] = [];
  const warnings: string[] = [];

  const name = normalizeName(input.name);
  if (!name) errors.push("нет имени");

  const age = Number.isFinite(input.age) ? Math.round(input.age) : 0;
  if (!age) errors.push("нет возраста");
  else if (age < MIN_AGE) errors.push(`возраст ${age} — младше ${MIN_AGE} публиковать нельзя`);
  else if (age > 60) warnings.push(`возраст ${age} — проверьте`);

  const city: City | undefined = CITIES.find((c) => c.slug === input.citySlug);
  if (!city) errors.push("город не распознан — выберите из списка");
  const citySlugs = [input.citySlug, ...(input.citySlugs ?? [])]
    .map((slug) => slug.trim().toLowerCase())
    .filter((slug, index, all) => !!slug && all.indexOf(slug) === index)
    .filter((slug) => CITIES.some((candidate) => candidate.slug === slug));

  let languages = normalizeLanguages(input.languages);
  if (languages.length === 0) {
    languages = ["Русский"];
    warnings.push("языки не указаны — поставлен «Русский»");
  }

  let heightCm = input.heightCm;
  if (heightCm != null && (heightCm < 140 || heightCm > 200)) {
    warnings.push(`рост ${heightCm} похож на опечатку — убран`);
    heightCm = null;
  }

  const bio = normalizeText(input.bio, LIMITS.bio);
  if (!bio) warnings.push("нет описания");

  const shortIntro = input.shortIntro.trim()
    ? normalizeText(input.shortIntro, LIMITS.shortIntro).replace(/\n+/g, " ")
    : buildShortIntro({ bio, citySlug: input.citySlug, languages });

  return {
    profile: {
      name,
      age,
      citySlug: city ? city.slug : "",
      citySlugs: city ? citySlugs : [],
      languages,
      interests: normalizeInterests(input.interests),
      heightCm,
      weightKg:
        input.weightKg != null && input.weightKg >= 35 && input.weightKg <= 200
          ? Math.round(input.weightKg)
          : null,
      bust: collapse(input.bust ?? "").slice(0, 30),
      measurements: collapse(input.measurements ?? "").slice(0, 40),
      details: normalizeDetails(input.details),
      availability: input.availability,
      travelAvailable: input.travelAvailable,
      featured: input.featured,
      shortIntro,
      bio,
    },
    errors,
    warnings,
  };
}

export const AVAILABILITY_RU: Record<Availability, string> = {
  available: "свободна",
  limited: "по записи",
  unavailable: "занята",
};
