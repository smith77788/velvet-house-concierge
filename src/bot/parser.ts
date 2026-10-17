import { CITIES, LANGUAGES, type Availability } from "@/lib/cities";
import { stripEmoji, type ProfileFields } from "@/lib/profile-format";

// Turn a channel post (caption or text) into raw profile fields.
//
// Two styles are understood, and may be mixed in one post:
//
// 1. Field template:
//      Имя: Алиса
//      Возраст: 24
//      Город: Москва
//      Описание: несколько строк текста…
//
// 2. A free-form channel post, as people actually write them:
//      🔥 Алиса, 24 года
//      📍 Москва, выезд в Сочи
//      Рост 175 · английский, французский
//      Люблю театр и гастрономию…
//      Связь: @manager · 5000₽/час
//
// Contacts, links, hashtags and prices are dropped. Physical attributes and
// other safe labelled facts are retained even when a source uses an unfamiliar
// questionnaire template.
// The result is raw; normalizeProfile() (lib/profile-format) gives the
// canonical form.

export type ParsedProfile = ProfileFields & {
  /** City text as written, when it did not match a known city. */
  cityRaw: string;
};

const KEY_ALIASES: Record<string, string> = {
  имя: "name",
  name: "name",
  الاسم: "name",
  اسم: "name",
  "имя модели": "name",
  модель: "name",
  возраст: "age",
  age: "age",
  العمر: "age",
  السن: "age",
  лет: "age",
  "сколько лет": "age",
  город: "city",
  города: "city",
  city: "city",
  cities: "city",
  المدينة: "city",
  المدن: "city",
  مدينة: "city",
  локация: "city",
  location: "city",
  место: "city",
  где: "city",
  база: "city",
  based: "city",
  "based in": "city",
  рост: "height",
  height: "height",
  الطول: "height",
  طول: "height",
  "рост см": "height",
  "height cm": "height",
  языки: "languages",
  язык: "languages",
  اللغات: "languages",
  اللغة: "languages",
  لغة: "languages",
  languages: "languages",
  language: "languages",
  spoken: "languages",
  "spoken languages": "languages",
  "знание языков": "languages",
  интересы: "interests",
  хобби: "interests",
  الاهتمامات: "interests",
  الهوايات: "interests",
  interests: "interests",
  увлечения: "interests",
  статус: "availability",
  доступность: "availability",
  التوفر: "availability",
  الحالة: "availability",
  availability: "availability",
  поездки: "travel",
  travel: "travel",
  السفر: "travel",
  traveling: "travel",
  путешествия: "travel",
  выезд: "travel",
  выезды: "travel",
  топ: "featured",
  top: "featured",
  vip: "featured",
  featured: "featured",
  избранное: "featured",
  тег: "intro",
  слоган: "intro",
  intro: "intro",
  кратко: "intro",
  описание: "bio",
  "о себе": "bio",
  الوصف: "bio",
  نبذة: "bio",
  bio: "bio",
  about: "bio",
  "описание модели": "bio",
  "обо мне": "bio",
  вес: "weight",
  weight: "weight",
  الوزن: "weight",
  poids: "weight",
  gewicht: "weight",
  peso: "weight",
  грудь: "bust",
  bust: "bust",
  الصدر: "bust",
  poitrine: "bust",
  busto: "bust",
  параметры: "measurements",
  "параметры тела": "measurements",
  measurements: "measurements",
  measurement: "measurements",
  bwh: "measurements",
  المقاسات: "measurements",
  "مقاسات الجسم": "measurements",
  размер: "size",
  цена: "_skip",
  стоимость: "_skip",
  прайс: "_skip",
  контакт: "_skip",
  контакты: "_skip",
  связь: "_skip",
  телефон: "_skip",
  whatsapp: "_skip",
  telegram: "_skip",
  price: "_skip",
  rate: "_skip",
  rates: "_skip",
  tariff: "_skip",
  tarif: "_skip",
  contact: "_skip",
  contacts: "_skip",
  body: "_skip",
  السعر: "_skip",
  التكلفة: "_skip",
  التواصل: "_skip",
  اتصال: "_skip",
  الهاتف: "_skip",
  واتساب: "_skip",
  تيليجرام: "_skip",
};

// Lowercase aliases → city slug. Checked as whole words. City names are read
// on every call: the owner can add cities from the admin panel at runtime.
const cityNameAliases = (): [RegExp, string][] =>
  CITIES.flatMap((c): [RegExp, string][] => [
    [wordRe(c.slug), c.slug],
    [wordRe(c.ru), c.slug],
    [wordRe(c.en), c.slug],
    ...(c.ar ? ([[wordRe(c.ar), c.slug]] as [RegExp, string][]) : []),
    ...(c.ruIn ? ([[wordRe(c.ruIn), c.slug]] as [RegExp, string][]) : []),
  ]);
const CITY_SHORTHANDS: [RegExp, string][] = [
  [wordRe("мск"), "moscow"],
  [wordRe("mow"), "moscow"],
  [wordRe("svo"), "moscow"],
  [wordRe("dme"), "moscow"],
  [wordRe("vko"), "moscow"],
  [wordRe("москве"), "moscow"],
  [wordRe("москву"), "moscow"],
  [wordRe("москвы"), "moscow"],
  [wordRe("moscow city"), "moscow"],
  [wordRe("спб"), "saint-petersburg"],
  [wordRe("spb"), "saint-petersburg"],
  [wordRe("led"), "saint-petersburg"],
  [wordRe("с-пб"), "saint-petersburg"],
  [wordRe("питер"), "saint-petersburg"],
  [wordRe("петербург"), "saint-petersburg"],
  [wordRe("петербурге"), "saint-petersburg"],
  [wordRe("питере"), "saint-petersburg"],
  [wordRe("санкт петербург"), "saint-petersburg"],
  [wordRe("санкт петербурге"), "saint-petersburg"],
  [wordRe("st petersburg"), "saint-petersburg"],
  [wordRe("екб"), "ekaterinburg"],
  [wordRe("svx"), "ekaterinburg"],
  [wordRe("екатеринбурге"), "ekaterinburg"],
  [wordRe("yekaterinburg"), "ekaterinburg"],
  [wordRe("екатеринбург"), "ekaterinburg"],
  [wordRe("кзн"), "kazan"],
  [wordRe("kzn"), "kazan"],
  [wordRe("казани"), "kazan"],
  [wordRe("новосиб"), "novosibirsk"],
  [wordRe("нск"), "novosibirsk"],
  [wordRe("ovb"), "novosibirsk"],
  [wordRe("новосибирске"), "novosibirsk"],
  [wordRe("сочи"), "sochi"],
  [wordRe("dxb"), "dubai"],
  [wordRe("auh"), "abu-dhabi"],
  [wordRe("дубаи"), "dubai"],
  [wordRe("дубае"), "dubai"],
  [wordRe("abudhabi"), "abu-dhabi"],
  [wordRe("أبو ظبي"), "abu-dhabi"],
  [wordRe("абу даби"), "abu-dhabi"],
  [wordRe("hkt"), "phuket"],
  [wordRe("пхукете"), "phuket"],
  [wordRe("пхукета"), "phuket"],
];

function wordRe(word: string): RegExp {
  const body = word
    .toLowerCase()
    .replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
    .replace(/[\s-]+/g, "[\\s-]+");
  return new RegExp(`(?<![\\p{L}])${body}(?![\\p{L}])`, "iu");
}

// Language stems → canonical name.
const LANGUAGE_STEMS: [RegExp, (typeof LANGUAGES)[number]][] = [
  [
    /(?<!\p{L})(русск|russian|rus|рус(?!\p{L})|ru(?!\p{L})|و?(?:الروس|الروسية|روسي|روسية))/iu,
    "Русский",
  ],
  [
    /(?<!\p{L})(английск|english|eng|англ(?!\p{L})|en(?!\p{L})|و?(?:الإنجليز|الانجليز|إنجليز|انجليز))/iu,
    "Английский",
  ],
  [/(?<!\p{L})(арабск|arabic|arab|ara|араб(?!\p{L})|ar(?!\p{L})|و?(?:العرب|عرب))/iu, "Арабский"],
  [
    /(?<!\p{L})(французск|french|fra|fre|франц(?!\p{L})|fr(?!\p{L})|و?(?:الفرنس|فرنس))/iu,
    "Французский",
  ],
  [
    /(?<!\p{L})(итальянск|italian|ita|итал(?!\p{L})|it(?!\p{L})|و?(?:الإيطال|الايطال|إيطال|ايطال))/iu,
    "Итальянский",
  ],
  [
    /(?<!\p{L})(испанск|spanish|spa|исп(?!\p{L})|es(?!\p{L})|و?(?:الإسبان|الاسبان|إسبان|اسبان))/iu,
    "Испанский",
  ],
  [
    /(?<!\p{L})(немецк|german|ger|deutsch|нем(?!\p{L})|de(?!\p{L})|و?(?:الألمان|الالمان|ألمان|المان))/iu,
    "Немецкий",
  ],
];
const LANGUAGE_ONLY_RE =
  /^(?:русск(?:ий|ая|ом)?|russian|rus|рус|ru|английск(?:ий|ая|ом)?|english|eng|англ|en|арабск(?:ий|ая|ом)?|arabic|arab|араб|ara|ar|французск(?:ий|ая|ом)?|french|fra|fre|франц|fr|итальянск(?:ий|ая|ом)?|italian|ita|итал|it|испанск(?:ий|ая|ом)?|spanish|spa|исп|es|немецк(?:ий|ая|ом)?|german|ger|deutsch|нем|de|و?(?:الروس(?:ية)?|روسي(?:ة)?|الإنجليز(?:ية)?|الانجليز(?:ية)?|إنجليز(?:ية)?|انجليز(?:ية)?|العرب(?:ية)?|عرب(?:ية)?|الفرنس(?:ية)?|فرنس(?:ية)?|الإيطال(?:ية)?|الايطال(?:ية)?|إيطال(?:ية)?|ايطال(?:ية)?|الإسبان(?:ية)?|الاسبان(?:ية)?|إسبان(?:ية)?|اسبان(?:ية)?|الألمان(?:ية)?|الالمان(?:ية)?|ألمان(?:ية)?|المان(?:ية)?))\s*[.!]?$/iu;
const LANGUAGE_HINT_RE =
  /язык|languages?|spoken|speak|говорю|владею|لغة|لغات|يتحدث|تتحدث|أتحدث|اتحدث|أتكلم|اتكلم/i;

const FALSE_RE =
  /^(нет|no|false|0|не(?!\p{L})|без(?!\p{L})|невозможн|لا|كلا|غير\s+(?:متاح|متاحة|متوفر|متوفرة|ممكن|ممكنة)|ممنوع)/iu;
const TRUE_RE = /^(да|yes|true|1|✓|✅|y|есть|возможны?|возможен|available|open|vip|top)$/i;

export function resolveCity(raw: string): string {
  // Keep the original text for the import audit, but resolve against a
  // stable representation: forwarded templates often add a marker, a
  // country, or zero-width formatting characters around the city.
  const v = raw
    .normalize("NFKC")
    .replace(/[\u200B-\u200D\uFEFF]/g, " ")
    .replace(/^[\s📍🏙🌆]*(?:г\.?|город|city|location|based\s+in)\s*[:=-]?\s*/iu, "")
    .trim();
  if (!v) return "";
  for (const [re, slug] of [...cityNameAliases(), ...CITY_SHORTHANDS]) if (re.test(v)) return slug;
  return "";
}

/** Resolve all known cities in a location value, preserving source order. */
export function resolveCities(raw: string): string[] {
  const parts = splitList(raw);
  const resolved: string[] = [];
  for (const part of parts) {
    const city = resolveCity(part);
    if (city && !resolved.includes(city)) resolved.push(city);
  }
  if (resolved.length > 1) return resolved;

  // Some templates omit separators (`Dubai Abu Dhabi`). The fallback scans
  // configured aliases only, never arbitrary words from the caption.
  const hits = [...cityNameAliases(), ...CITY_SHORTHANDS]
    .flatMap(([pattern, slug]) => {
      const match = raw.match(pattern);
      return match?.index == null ? [] : [{ slug, index: match.index, length: match[0].length }];
    })
    .sort((a, b) => a.index - b.index || b.length - a.length);
  for (const hit of hits) if (!resolved.includes(hit.slug)) resolved.push(hit.slug);
  return resolved;
}

function looksLikeLocationLine(raw: string, cityCount: number): boolean {
  if (
    /(?:based\s+in|location|live\s+in|живу\s+(?:в|из|на)|сейчас\s+(?:в|из|на)|нахожусь\s+(?:в|из|на))(?:\s|$)/iu.test(
      raw,
    )
  )
    return true;
  if (/^\s*(?:в|из|на|г\.?|город|city)(?:\s|$)/iu.test(raw)) return true;
  if (cityCount > 1) return true;

  let remainder = raw;
  for (const [pattern] of [...cityNameAliases(), ...CITY_SHORTHANDS]) {
    const global = new RegExp(
      pattern.source,
      pattern.flags.includes("g") ? pattern.flags : `${pattern.flags}g`,
    );
    remainder = remainder.replace(global, " ");
  }
  return (
    remainder
      .replace(/[\s,.;:|/\\+&·–—-]+/gu, " ")
      .replace(/\b(?:и|and|و|центр|center|uae|uae|emirates)\b/giu, " ")
      .trim().length === 0
  );
}

function resolveAvailability(raw: string): Availability {
  const v = raw.trim().toLowerCase();
  if (/огранич|запис|предзаказ|limited|appointment|part|محدود|بحجز|موعد/.test(v)) return "limited";
  if (
    /занят|busy|unavail|нет|لا\s*يمكن|غير\s*(?:متاح|متاحة|متوفر|متوفرة|ممكن|ممكنة)|مشغول|مشغولة/.test(
      v,
    )
  )
    return "unavailable";
  return "available";
}

export function splitList(raw: string): string[] {
  return raw
    .split(/[,،;/·|•+&]+|\s+(?:и|and|و)\s+|\n+/iu)
    .map((x) => x.trim())
    .filter(Boolean);
}

function detectLanguages(text: string): string[] {
  return LANGUAGE_STEMS.filter(([re]) => re.test(text)).map(([, name]) => name);
}

export function toLanguages(raw: string): string[] {
  const detected = detectLanguages(raw);
  return detected.length ? [...new Set(detected)] : [...new Set(splitList(raw))];
}

function normalizeDigits(text: string): string {
  return text.replace(/[０-９٠-٩۰-۹]/g, (digit) => {
    const code = digit.charCodeAt(0);
    const offset = code >= 0xff10 ? code - 0xff10 : code >= 0x06f0 ? code - 0x06f0 : code - 0x0660;
    return String(offset);
  });
}

function languageValue(raw: string): string {
  return raw
    .replace(
      /^(?:язык[а-я]*|languages?|spoken(?:\s+languages?)?|speak(?:ing)?|говорю(?:\s+на)?|владею)\s*[:-]?\s*/iu,
      "",
    )
    .replace(/^(?:(?:ال)?لغ(?:ة|ات)|[يتأا]حدث|[أا]تكلم)\s*[:-]?\s*/iu, "")
    .replace(
      /^.*?\b(?:spoken(?:\s+languages?)?|speak(?:ing)?|говорю(?:\s+на)?|владею)\s*[:-]?\s*/iu,
      "",
    )
    .replace(/\s+(?:язык[а-я]*|languages?)\s*[.!]?$/iu, "")
    .replace(/\s+(?:ال)?لغ(?:ة|ات)\s*[.!]?$/iu, "")
    .trim();
}

/** Remove contacts, links, hashtags and the leading bullets/emoji of a line. */
function cleanLine(line: string): string {
  return (
    normalizeDigits(stripEmoji(line))
      // Channel managers often copy captions from Markdown templates. The
      // markup is presentation only and must not become part of a field label.
      .replace(/\u200B|\u200C|\u200D|\uFEFF/g, "")
      .replace(/[*_`~]/g, "")
      .replace(/https?:\/\/\S+|t\.me\/\S+|www\.\S+/gi, " ")
      .replace(/(^|\s)@[\w\d_]{3,}/g, " ")
      .replace(/(^|\s)#[\p{L}\d_]+/gu, " ")
      .replace(/\+?\d[\d\s()-]{8,}\d/g, " ")
      .replace(/^[\s\-–—•·*>|_~]+/, "")
      .replace(/[ \t]+/g, " ")
      .trim()
  );
}

const PRICE_RE =
  /(\d[\d\s]*\s*(₽|руб|р\.|\$|usd|aed|дирх|€|eur|k(?!\p{L})|к(?!\p{L})|тыс))|(^|\s)(час|ночь|сутки)\s*[-–—:]?\s*\d/iu;
const PARAMS_RE =
  /(\b\d{2,3}\s*[/x×]\s*\d{2,3}\s*[/x×]\s*\d{2,3}\b)|(^|\s)(вес|грудь|размер|параметры|bust|weight)(\s|$|:)/i;
const CONTACT_RE =
  /(^|\s)(связь|контакт|запись|пиши(те)?|звони(те)?|бронь|бронирование|whatsapp|telegram|viber|тел\.?)(\s|$|:)/i;

const AGE_MARKER = String.raw`(?:лет(?:него|няя|ний)?|год(?:а|ы|иков?)?|л\.?|г\.?|سنة|سنوات|عام(?:ا|ين)?|y(?:\s*(?:[./]\s*)?o\.?)?|years?(?:\s*[- ]?\s*old)?|yrs?\.?|yo)`;
const NAME_AGE_RE = new RegExp(
  String.raw`^([\p{L}][\p{L}'’]*(?:[\s-]+[\p{L}][\p{L}'’]*){0,2})\s*[,|–—-]?\s*(\d{2})(?:\s*[-–—]?\s*${AGE_MARKER})?(?![\p{L}\d])`,
  "iu",
);
const AGE_RE = new RegExp(String.raw`(?<!\d)(\d{2})\s*[-–—]?\s*${AGE_MARKER}(?![\p{L}\d])`, "iu");
const HEIGHT_RE =
  /(?:рост\s*[:=–—-]?\s*(\d{2,3}(?:[.,]\d{1,2})?)\s*(см|سم|cm|м|م|m)?|(?<!\d)((?:1[4-9]\d|200))\s*(см|سم|cm)|(?<!\d)(1[.,]\d{2})\s*(м|م|m))/iu;
const BARE_AGE_RE = /^(?:1[89]|[2-9]\d)$/u;
const BARE_HEIGHT_RE = /^(?:(?:1[4-9]\d|200)\s*(?:см|cm)?|1[.,]\d{2}\s*(?:м|m)?)$/iu;
const BARE_HEIGHT_PREFIX_RE = /^(?:1[4-9]\d|200|1[.,]\d{2})\s*(?:см|cm|м|m)?(?=\s*(?:[·|,;•]|$))/iu;

function normalizeLabel(raw: string): string {
  return stripEmoji(raw)
    .toLocaleLowerCase("ru")
    .replace(/ё/g, "е")
    .replace(/[()[\]{}]/g, " ")
    .replace(/[_.]/g, " ")
    .replace(/[\s_-]+/g, " ")
    .trim();
}

function keyForLabel(raw: string): string | undefined {
  const label = normalizeLabel(raw);
  return KEY_ALIASES[label];
}

function parseSingleFieldLine(line: string): { key: string; value: string } | null {
  // Accept the common forms `Age: 24`, `Age — 24`, `Age = 24`, `Age | 24`
  // and the compact `Age 24`. The key is still checked against the allow-list,
  // so ordinary prose is never swallowed as a field by accident.
  const match = line.match(/^([\p{L}\d][\p{L}\d _./()&+-]{1,48}?)\s*(?::|：|=|\||[-–—])\s*(.*)$/u);
  const explicit = line.match(/^([\p{L}\d][\p{L}\d _./()&+-]{1,48}?)\s*[:：=|]\s*(.*)$/u);
  const compact = match ?? line.match(/^([\p{L}][\p{L} ]{1,32}?)\s+(.+)$/u);
  if (!compact) return null;
  const key = keyForLabel(compact[1]);
  if (key) return { key, value: compact[2].trim() };
  // Preserve unknown explicit `label: value` facts. Compact prose without a
  // delimiter is deliberately not accepted, otherwise a normal sentence
  // could accidentally become a public attribute.
  if (explicit) return { key: `detail:${explicit[1].trim()}`, value: explicit[2].trim() };
  return null;
}

const FIELD_LABEL_PATTERN = Object.keys(KEY_ALIASES)
  .sort((a, b) => b.length - a.length)
  .map((label) => label.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/\s+/g, "\\s+"))
  .join("|");

const INLINE_FIELD_SPLIT_RE = new RegExp(
  String.raw`\s*(?:[|;](?=\s*(?:${FIELD_LABEL_PATTERN})\s*(?::|：|=|[-–—]|\s))|,(?=\s*(?:${FIELD_LABEL_PATTERN})\s*(?::|：|=|[-–—]|\s)))\s*`,
  "iu",
);

/**
 * Parse both a normal field line and compact templates such as
 * `Name: Alina | Age: 24 | City: Dubai` or `Возраст 24 года, Город Москва`.
 * A separator is considered a field boundary only when the next segment is
 * also a known label, so values like `Languages: English | French` remain a
 * single list value.
 */
function parseFieldLine(line: string): { key: string; value: string }[] {
  const chunks = line.split(INLINE_FIELD_SPLIT_RE).filter(Boolean);
  if (chunks.length > 1) {
    const parsed = chunks.map(parseSingleFieldLine);
    if (parsed.every((part): part is { key: string; value: string } => !!part)) return parsed;
  }
  const single = parseSingleFieldLine(line);
  return single ? [single] : [];
}

function ageFromValue(raw: string): string {
  // A labelled value may contain extra text. Take only a plausible age and
  // leave the final under-18/implausible decision to normalizeProfile().
  const value = normalizeDigits(raw).match(/(?<!\d)(\d{1,2})(?!\d)/)?.[1] ?? "";
  const age = Number(value);
  return age >= 1 && age <= 99 ? value : "";
}

function heightFromMatch(match: RegExpMatchArray): string {
  const raw = match[1] ?? match[3] ?? match[5] ?? "";
  const unit = (match[2] ?? match[4] ?? match[6] ?? "").toLowerCase();
  if (!raw) return "";
  const value = Number(raw.replace(",", "."));
  if (!Number.isFinite(value)) return "";
  return unit === "м" || unit === "م" || unit === "m" || value < 10
    ? String(Math.round(value * 100))
    : String(Math.round(value));
}

function heightFromValue(raw: string): string {
  const match = raw.match(HEIGHT_RE);
  if (match) return heightFromMatch(match);
  const decimal = raw.match(/^\s*(1[.,]\d{2})\s*(?:м|m)?\s*$/iu);
  if (decimal) return String(Math.round(Number(decimal[1].replace(",", ".")) * 100));
  const bare = raw.match(/(?<!\d)(\d{2,3})(?!\d)/)?.[1] ?? "";
  return bare;
}

function heightTail(raw: string): string {
  return raw
    .replace(/^\s*\d{1,3}(?:[.,]\d{1,2})?\s*(?:см|سم|cm|м|م|m)?(?=$|[\s,;·|•])/iu, "")
    .replace(/^[\s,;·|•]+/, "")
    .trim();
}

export function parseProfileCaption(caption: string): ParsedProfile {
  const fields: Record<string, string> = {};
  const free: string[] = [];
  let bioLines: string[] | null = null;
  const details: { label: string; value: string }[] = [];

  const rawLines = caption.replace(/\r/g, "").split("\n");
  const cityHints: string[] = [];
  const addCityHint = (raw: string) => {
    for (const city of resolveCities(raw)) if (!cityHints.includes(city)) cityHints.push(city);
  };

  for (const raw of rawLines) {
    // City hashtags (#москва) are a strong hint even though tags are dropped.
    for (const tag of raw.match(/#[\p{L}_]+/gu) ?? []) {
      addCityHint(tag.slice(1).replace(/_/g, " "));
    }
    let line = cleanLine(raw);
    // "…люблю музыку. Связь: @manager" — keep the text, drop the contact tail.
    const contact = line.search(CONTACT_RE);
    if (contact > 0) line = line.slice(0, contact).replace(/[\s,;:|–—-]+$/, "");

    if (bioLines) {
      // After "Описание:" every line is bio, except trailing contacts/prices.
      if (!line) bioLines.push("");
      else if (!PRICE_RE.test(line) && !CONTACT_RE.test(line)) bioLines.push(line);
      continue;
    }
    if (!line) {
      free.push("");
      continue;
    }

    // Body data appears in many channel conventions, including fully
    // unlabelled blocks (`170/60`, then `3-3.5`, then `84/62/90`). Extract it
    // before the general field parser so it cannot be mistaken for prose.
    const measurements = line.match(/(?<!\d)(\d{2,3}\s*[/x×]\s*\d{2,3}\s*[/x×]\s*\d{2,3})(?!\d)/u);
    if (measurements) {
      fields.measurements ||= measurements[1].replace(/\s+/g, "");
      if (measurements[0] === line) continue;
    }
    const heightWeight = line.match(/^((?:1[4-9]\d|200))\s*[/x×]\s*((?:[3-9]\d|1\d{2}|200))$/u);
    if (heightWeight) {
      fields.height ||= heightWeight[1];
      fields.weight ||= heightWeight[2];
      continue;
    }
    const weight = line.match(/(?:вес|weight|poids|gewicht|peso|الوزن)\s*[:=–—-]?\s*(\d{2,3})/iu);
    if (weight) fields.weight ||= weight[1];
    const bust = line.match(
      /(?:натуральн(?:ая|ой)?\s+)?(?:грудь|bust|poitrine|busto|الصدر)\s*[:=–—-]?\s*(\d(?:[.,]\d+|\s*[-–]\s*\d+(?:[.,]\d+)?)?)/iu,
    );
    if (bust) fields.bust ||= bust[1].replace(/\s+/g, "").replace(",", ".");
    if (
      fields.height &&
      fields.weight &&
      !fields.bust &&
      /^\d(?:[.,]\d+|\s*[-–]\s*\d+(?:[.,]\d+)?)?$/.test(line)
    ) {
      fields.bust = line.replace(/\s+/g, "").replace(",", ".");
      continue;
    }

    const labelled = parseFieldLine(line);
    if (labelled.length) {
      for (const { key, value: rawValue } of labelled) {
        const value = rawValue.trim();
        if (key === "_skip") continue;
        if (key.startsWith("detail:")) {
          const label = key.slice(7);
          if (!PRICE_RE.test(`${label}: ${value}`) && !CONTACT_RE.test(`${label}: ${value}`))
            details.push({ label, value });
          continue;
        }
        if (key === "bio") {
          bioLines = value ? [value] : [];
          continue;
        }
        if (key === "city") {
          fields.city = fields.city ? `${fields.city}, ${value}` : value;
          continue;
        }
        if (key === "age") fields[key] = ageFromValue(value) || value;
        else if (key === "height") {
          fields[key] = heightFromValue(value);
          const tail = heightTail(value);
          if (!fields.languages && detectLanguages(tail).length) fields.languages = tail;
        } else if (key === "weight") {
          fields[key] = value.match(/\d{2,3}/)?.[0] ?? "";
        } else if (key === "bust") fields[key] = value;
        else if (key === "measurements")
          fields[key] = value.match(/\d{2,3}\s*[/x×-]\s*\d{2,3}\s*[/x×-]\s*\d{2,3}/)?.[0] ?? value;
        else if (key === "size") details.push({ label: "Размер", value });
        else fields[key] = value;
      }
      continue;
    }
    // A 📍 pin marks the location line, even for a city we do not serve.
    if (/^\s*(📍|🏙|🌆|(?:г\.\s*|г\s+))/iu.test(raw)) {
      const location = line.replace(/^г(?:\.\s*|\s+)/iu, "");
      fields.city = fields.city ? `${fields.city}, ${location}` : location;
      continue;
    }
    if (PRICE_RE.test(line) || PARAMS_RE.test(line) || CONTACT_RE.test(line)) {
      // Height often shares a line with body parameters: keep just the height.
      const h = line.match(HEIGHT_RE);
      if (h && !fields.height) fields.height = heightFromMatch(h);
      continue;
    }
    free.push(line);
  }

  // ---- free-form detection over the remaining lines ----
  const bio: string[] = [];
  for (const line of free) {
    if (!line) {
      bio.push("");
      continue;
    }
    let rest = line;

    // Some channel templates put age and height on their own numeric rows:
    // `Alina\n24\nMoscow\n175`. Only accept unambiguous standalone values so
    // prices, phone numbers and prose are not mistaken for profile fields.
    if (!fields.age && BARE_AGE_RE.test(rest)) {
      fields.age = rest;
      continue;
    }
    if (!fields.height && BARE_HEIGHT_RE.test(rest)) {
      fields.height = heightFromValue(rest);
      continue;
    }

    if (!fields.name) {
      const na = rest.match(NAME_AGE_RE);
      if (na) {
        fields.name = na[1];
        fields.age ||= na[2];
        rest = rest.slice(na[0].length);
      }
    }
    if (!fields.age) {
      const a = rest.match(AGE_RE);
      if (a) {
        fields.age = a[1];
        rest = rest.replace(a[0], " ");
      }
    }
    const h = rest.match(HEIGHT_RE);
    if (h) {
      fields.height ||= heightFromMatch(h);
      rest = rest.replace(h[0], " ");
    }
    if (!fields.height) {
      const bareHeight = rest.match(BARE_HEIGHT_PREFIX_RE);
      if (bareHeight) {
        fields.height = heightFromValue(bareHeight[0]);
        rest = rest.slice(bareHeight[0].length);
      }
    }
    const citySlugs = resolveCities(rest);
    const isShort = rest.replace(/[^\p{L}]/gu, "").length < 40;
    const detectedLanguages = detectLanguages(rest);
    const locationLike =
      citySlugs.length > 0 && isShort && looksLikeLocationLine(rest, citySlugs.length);
    if (locationLike) fields.city = fields.city ? `${fields.city}, ${rest}` : rest;
    if (
      LANGUAGE_HINT_RE.test(rest) ||
      (isShort && (detectedLanguages.length >= 2 || LANGUAGE_ONLY_RE.test(rest)))
    ) {
      fields.languages ||= languageValue(rest);
      continue;
    }
    if (/выезд|поездк|путешеств|travel|سفر|السفر|خروج/iu.test(rest) && isShort) {
      fields.travel ||= /нет|не\s|без|no\b|لا|كلا|غير\s+(?:متاح|ممكن)/iu.test(rest) ? "нет" : "да";
      continue;
    }
    if (locationLike) continue; // a "📍 Москва, центр" line
    rest = rest.replace(/^[\s,.;:|–—-]+/, "").trim();
    // A bare name on the first line ("Алиса") with the age elsewhere.
    if (!fields.name && bio.every((b) => !b) && /^[A-ZА-ЯЁ][a-zа-яё]{1,15}$/u.test(rest)) {
      fields.name = rest;
      continue;
    }
    if (rest.replace(/[^\p{L}]/gu, "").length >= 3) bio.push(rest);
  }

  const bioText = (bioLines ?? bio)
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  const cityText = fields.city ?? "";
  const citySlugs = [...new Set([...resolveCities(cityText), ...cityHints])];

  return {
    name: fields.name?.trim() ?? "",
    age: fields.age ? parseInt(fields.age, 10) || 0 : 0,
    citySlug: citySlugs[0] ?? "",
    citySlugs,
    cityRaw: cityText.trim(),
    languages: fields.languages ? toLanguages(fields.languages) : [],
    interests: fields.interests ? splitList(fields.interests) : [],
    heightCm: fields.height ? parseInt(fields.height, 10) || null : null,
    weightKg: fields.weight ? parseInt(fields.weight, 10) || null : null,
    bust: fields.bust?.trim() ?? "",
    measurements: fields.measurements?.trim() ?? "",
    details,
    availability: resolveAvailability(fields.availability ?? ""),
    travelAvailable: fields.travel ? !FALSE_RE.test(fields.travel.trim()) : true,
    featured: fields.featured ? TRUE_RE.test(fields.featured.trim()) : false,
    shortIntro: fields.intro?.trim() ?? "",
    bio: bioLines ? bioText : free.some(Boolean) ? bioText : "",
  };
}
