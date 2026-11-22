/**
 * Explicit vocabulary that must never reach a guest: the agency offers time
 * and company, never intimate services. Besides plain words this covers the
 * trade shorthand («МБР», «классика», «окончание…») that reads innocent to a
 * newcomer but is an unambiguous price-list item to Telegram moderators and
 * regulators. One list, used to refuse new text and to hide stored text.
 */
const WORDS = [
  "секс",
  "интим",
  "минет",
  "оральн",
  "эроти",
  "порн",
  "голая",
  "обнаж",
  "без\\s*презерват",
  "без\\s*резинк",
  "в\\s*резинке",
  "массаж\\s*(?:с|эро)",
  "фетиш",
  "fetish",
  "массаж",
  "massage",
  "анилинг",
  "фистинг",
  "страпон",
  "окончани[ея]\\s*(?:в|на)",
  "золот\\p{L}*\\s*дожд",
  "лесби",
  "групповух",
  "группов\\p{L}*\\s*(?:секс|встреч)",
  "глубок\\p{L}*\\s*(?:минет|горл)",
  "ролев\\p{L}*\\s*игр",
  "интим-?игрушк",
  "секс-?игрушк",
  "доминаци",
  "госпож",
  "рабын",
  "escort\\s*service",
];

// Short codes and words that are explicit only as whole words
// («классика» as a service, not «классическая музыка»).
const WHOLE = [
  "анал(?:ьн\\p{L}*)?",
  "куни(?:лингус\\p{L}*)?",
  "конч(?:и|ит\\p{L}*|у|ал\\p{L}*|ать)",
  "мбр",
  "мвр",
  "гмбр",
  "гм",
  "дп",
  "бдсм",
  "bdsm",
  "классик[аиу]",
  "классика\\s*\\+",
  "69",
  "gfe",
  "pse",
  "owo",
  "cim",
  "cof",
  "daty",
  "sex",
  "nude",
  "anal",
  "blowjob",
  "bj",
];

export const EXPLICIT_RE = new RegExp(
  `(?:${WORDS.join("|")})|(?<![\\p{L}\\p{N}])(?:${WHOLE.join("|")})(?![\\p{L}\\p{N}])`,
  "iu",
);

export function isExplicit(text: string | null | undefined): boolean {
  return !!text && EXPLICIT_RE.test(text);
}

/**
 * The text without the sentences or list items that carry explicit words.
 * Everything neutral stays as written, so a bio with one bad line still reads.
 */
export function stripExplicit(text: string | null | undefined): string {
  if (!text || !isExplicit(text)) return text ?? "";
  return text
    .split(/(?<=[.!?…;\n])\s*|\s*[•·|]\s*|,\s*(?=\S)/u)
    .filter((part) => part.trim() && !isExplicit(part))
    .join(" ")
    .replace(/\s+([.,!?;])/g, "$1")
    .replace(/\s{2,}/g, " ")
    .trim();
}
