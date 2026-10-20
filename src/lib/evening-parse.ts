import { addDays } from "./calendar";
import { CITIES } from "./cities";
import type { Duration } from "./model-agent";

// «Вечер одной фразой»: what the guest wants, read from one free sentence
// ("завтра около девяти, часа на три, как в прошлый раз, в Москве"). This is
// the rule-based reader that works with no AI at all; when a free AI model is
// configured (src/server/llm.ts) its reading is merged over this one.

export type EveningAsk = {
  /** YYYY-MM-DD */
  day: string | null;
  /** "21:00", when the guest named a time. */
  time: string | null;
  duration: Duration | null;
  citySlug: string | null;
  /** Profile names the guest mentioned. */
  names: string[];
  /** "Как в прошлый раз": the guest's earlier choices come first. */
  likeBefore: boolean;
};

export const EMPTY_ASK: EveningAsk = {
  day: null,
  time: null,
  duration: null,
  citySlug: null,
  names: [],
  likeBefore: false,
};

const WEEKDAYS: [RegExp, number][] = [
  [/понедельник|monday/, 0],
  [/вторник|tuesday/, 1],
  [/сред[уаы]|wednesday/, 2],
  [/четверг|thursday/, 3],
  [/пятниц|friday/, 4],
  [/суббот|saturday/, 5],
  [/воскресень|sunday/, 6],
];

const MONTHS: [RegExp, number][] = [
  [/январ|jan/, 1],
  [/феврал|feb/, 2],
  [/март|mar(?!t)/, 3],
  [/апрел|apr/, 4],
  [/ма[йя]|may/, 5],
  [/июн|jun/, 6],
  [/июл|jul/, 7],
  [/август|aug/, 8],
  [/сентябр|sep/, 9],
  [/октябр|oct/, 10],
  [/ноябр|nov/, 11],
  [/декабр|dec/, 12],
];

const WORD_HOURS: Record<string, number> = {
  час: 1,
  одного: 1,
  два: 2,
  двух: 2,
  три: 3,
  трех: 3,
  четыре: 4,
  четырех: 4,
  пять: 5,
  шесть: 6,
  семь: 7,
  восемь: 8,
  девять: 9,
  десять: 10,
  одиннадцать: 11,
  двенадцать: 12,
  пяти: 5,
  шести: 6,
  семи: 7,
  восьми: 8,
  девяти: 9,
  десяти: 10,
  одиннадцати: 11,
  двенадцати: 12,
};

const weekdayOf = (day: string) => (new Date(`${day}T12:00:00Z`).getUTCDay() + 6) % 7;

function readDay(t: string, today: string): string | null {
  if (/послезавтра|day after tomorrow/.test(t)) return addDays(today, 2);
  if (/завтра|tomorrow/.test(t)) return addDays(today, 1);
  if (/сегодня|today|tonight|вечером сегодня/.test(t)) return today;
  const iso = t.match(/\b(\d{4})-(\d{2})-(\d{2})\b/);
  if (iso) return `${iso[1]}-${iso[2]}-${iso[3]}`;
  const dm = t.match(/\b(\d{1,2})[./](\d{1,2})(?:[./](\d{2,4}))?\b/);
  const named = t.match(/\b(\d{1,2})\s+([а-яёa-z]+)/);
  let d = 0;
  let m = 0;
  if (dm) [d, m] = [Number(dm[1]), Number(dm[2])];
  else if (named) {
    const hit = MONTHS.find(([re]) => re.test(named[2]));
    if (hit) [d, m] = [Number(named[1]), hit[1]];
  }
  if (d >= 1 && d <= 31 && m >= 1 && m <= 12) {
    const year = Number(today.slice(0, 4));
    const pad = (n: number) => String(n).padStart(2, "0");
    let day = `${year}-${pad(m)}-${pad(d)}`;
    if (day < today) day = `${year + 1}-${pad(m)}-${pad(d)}`;
    return day;
  }
  for (const [re, wd] of WEEKDAYS) {
    if (re.test(t)) {
      const shift = (wd - weekdayOf(today) + 7) % 7;
      return addDays(today, shift);
    }
  }
  return null;
}

// The text arrives lower-cased with punctuation turned into spaces and a
// space at each end, so " word " stands for a word boundary (JavaScript's \b
// does not know Cyrillic letters).
function readTime(t: string): string | null {
  const hm = t.match(/ (?:в |к |около |at |around )?([01]?\d|2[0-3])[:.]([0-5]\d) /);
  if (hm) return `${hm[1].padStart(2, "0")}:${hm[2]}`;
  const h = t.match(/ (?:в|к|около|at|around) ([01]?\d|2[0-3]) (?!час|ч |hour)/);
  const word = t.match(/ (?:в|к|около) ([а-я]+)(?: (вечера|ночи|утра|дня))? /);
  let hour: number | null = h ? Number(h[1]) : null;
  let evening = /вечер|ночи| pm |evening|night/.test(t);
  if (hour == null && word && WORD_HOURS[word[1]] && word[1] !== "час") {
    hour = WORD_HOURS[word[1]];
    if (word[2] === "утра" || word[2] === "дня") evening = false;
  }
  if (hour == null) return null;
  if (evening && hour < 12 && hour >= 5) hour += 12;
  // "в девять" with no other hint: an evening service means 21:00.
  if (hour >= 6 && hour <= 11 && !/утр|morning| am /.test(t)) hour += 12;
  return `${String(hour).padStart(2, "0")}:00`;
}

function readDuration(t: string): Duration | null {
  if (/уикенд|выходны|weekend/.test(t)) return "weekend";
  if (/поездк|путешеств|trip|travel/.test(t)) return "travel";
  if (/сутки|24\s*час|24h|whole day|на весь день/.test(t)) return "24h";
  if (/ужин|dinner/.test(t)) return "dinner";
  // "на 3 часа", "три часа", "часа на три", "2h"
  const n =
    t.match(/ час(?:а|ов)? на (\d+|[а-я]+) /) ??
    t.match(/ (\d+|[а-я]+) ?(?:-?х )?(?:час|ч |hours?|h )/);
  if (n) {
    const v = /^\d+$/.test(n[1]) ? Number(n[1]) : (WORD_HOURS[n[1]] ?? (n[1] === "пару" ? 2 : 0));
    if (v >= 1 && v <= 2) return "2h";
    if (v >= 3 && v <= 6) return "3h";
    if (v >= 7 && v <= 23) return "evening";
    if (v >= 24) return "24h";
  }
  if (/весь вечер|на вечер|evening/.test(t)) return "evening";
  return null;
}

function readCity(t: string): string | null {
  for (const c of CITIES) {
    const stem = (s: string) => s.toLowerCase().slice(0, Math.max(4, s.length - 2));
    if ([c.ru, c.en, c.ruIn.replace(/^в(о)?\s+/, "")].some((n) => n && t.includes(stem(n))))
      return c.slug;
  }
  if (/ мск | msk /.test(t)) return "moscow";
  if (/ спб |питер/.test(t)) return "saint-petersburg";
  return null;
}

/**
 * Read one sentence. `names` are the catalogue's profile names, so a mention
 * of one ("как Диана", "с Алисой") is found in any grammatical case.
 */
export function parseEvening(
  text: string,
  today: string,
  names: readonly string[] = [],
): EveningAsk {
  const t = ` ${text
    .toLowerCase()
    .replace(/ё/g, "е")
    .replace(/[^\p{L}\d:./-]+/gu, " ")
    .replace(/(\D)[.](?=\s|$)/g, "$1 ")} `;
  const found = names.filter((n) => {
    const s = n.toLowerCase().replace(/ё/g, "е");
    return s.length >= 3 && t.includes(s.slice(0, Math.max(3, s.length - 1)));
  });
  return {
    day: readDay(t, today),
    time: readTime(t),
    duration: readDuration(t),
    citySlug: readCity(t),
    names: [...new Set(found)],
    likeBefore:
      /как в прошлый|как прошлый|как тогда|like last time|same as before|как обычно|as usual/.test(
        t,
      ),
  };
}

/** The AI's reading over the rules' one: only well-formed values win. */
export function mergeAsk(base: EveningAsk, ai: Partial<EveningAsk> | null): EveningAsk {
  if (!ai) return base;
  const day = typeof ai.day === "string" && /^\d{4}-\d{2}-\d{2}$/.test(ai.day) ? ai.day : null;
  const time =
    typeof ai.time === "string" && /^([01]\d|2[0-3]):[0-5]\d$/.test(ai.time) ? ai.time : null;
  const durations: readonly string[] = [
    "2h",
    "3h",
    "evening",
    "dinner",
    "24h",
    "weekend",
    "travel",
  ];
  const duration =
    typeof ai.duration === "string" && durations.includes(ai.duration)
      ? (ai.duration as Duration)
      : null;
  const citySlug =
    typeof ai.citySlug === "string" && CITIES.some((c) => c.slug === ai.citySlug)
      ? ai.citySlug
      : null;
  const names = Array.isArray(ai.names)
    ? ai.names.filter((n): n is string => typeof n === "string" && n.length < 40)
    : [];
  return {
    day: day ?? base.day,
    time: time ?? base.time,
    duration: duration ?? base.duration,
    citySlug: citySlug ?? base.citySlug,
    names: [...new Set([...base.names, ...names])].slice(0, 5),
    likeBefore: base.likeBefore || ai.likeBefore === true,
  };
}
