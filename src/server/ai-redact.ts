// What never leaves for an AI model, whoever the provider is. The model only
// needs the meaning of a message (what, when, which city, how long), never who
// the person is or where exactly they will be.
//
// Masked: links, e-mails, @usernames, phone numbers, street addresses and house
// numbers, hotel names, room/apartment numbers, passport and document numbers,
// car plates, dates of birth, full names with a patronymic. With `names` (the
// person's own Telegram name, for example) those exact words are masked too,
// and so is a name the person gives when introducing themselves.
//
// Kept on purpose: city, day and time of the meeting, duration, a first name on
// its own: the reception and «evening in one sentence» need them to understand
// a request, and alone they do not identify anyone.

// JS \b only knows ASCII letters; Cyrillic needs explicit look-arounds.
const L = "\\p{L}";
const NB = `(?<![${L}\\d])`; // not after a letter or digit
const NA = `(?![${L}\\d])`; // not before a letter or digit

const re = (src: string, flags = "giu") => new RegExp(src, flags);

const STREET =
  "(?:ул\\.|улиц[аеуы]|просп\\.|проспект[аеу]?|пр-т|пр-кт|переул(?:ок|ке|ка)|пер\\.|набережн(?:ая|ой|ую)|наб\\.|шоссе|бульвар[аеу]?|б-р|площад(?:ь|и)|пл\\.|проезд[аеу]?|street|st\\.|avenue|ave\\.|road|rd\\.|boulevard|blvd\\.)";

// Hotel chains and Moscow/Petersburg/Dubai landmarks guests name without the
// word «hotel». Lowercase; matched as whole words.
const HOTEL_NAMES = [
  "ritz[- ]carlton",
  "ritz",
  "four seasons",
  "st\\.? regis",
  "hilton",
  "marriott",
  "hyatt",
  "radisson",
  "sheraton",
  "novotel",
  "ibis",
  "kempinski",
  "mandarin oriental",
  "intercontinental",
  "holiday inn",
  "crowne plaza",
  "swiss[oô]tel",
  "pullman",
  "sofitel",
  "rixos",
  "jumeirah",
  "fairmont",
  "raffles",
  "shangri[- ]la",
  "waldorf",
  "atlantis",
  "burj al arab",
  "address downtown",
  "lotte",
  "savoy",
  "baltschug",
  "балчуг",
  "метрополь",
  "metropol",
  "националь",
  "арарат",
  "ararat",
  "ритц",
  "хилтон",
  "мариотт",
  "марриотт",
  "хаятт",
  "редиссон",
  "рэдиссон",
  "шератон",
  "новотель",
  "ибис",
  "кемпински",
  "лотте",
  "савой",
  "англетер",
  "астория",
];

const RULES: [RegExp, string][] = [
  // Contacts first: a phone inside an address must not become «[адрес] 123».
  [re("https?:\\/\\/\\S+"), "[ссылка]"],
  [re("[\\w.+-]+@[\\w-]+\\.[\\w.]+", "g"), "[почта]"],
  [re("@[A-Za-z0-9_]{4,}", "g"), "[ник]"],
  [re("t\\.me\\/[A-Za-z0-9_]{4,}", "gi"), "[ник]"],
  // Dates of birth: only when called so, meeting dates stay.
  [
    re(
      `(?:дата рождения|д\\.\\s?р\\.|д\\/р|родил(?:ся|ась)|born|date of birth|dob)[:\\s]*\\d{1,2}[./-]\\d{1,2}[./-]\\d{2,4}`,
    ),
    "[дата рождения]",
  ],
  // Passport / document numbers: «паспорт 45 10 123456», «4510 123456».
  [
    re(`(?:паспорт\\w*|passport|в\\/у|права|снилс|инн)[:\\s№#]*[\\d][\\d\\s-]{5,14}\\d`),
    "[документ]",
  ],
  [re(`${NB}\\d{2}\\s?\\d{2}\\s?№?\\s?\\d{6}${NA}`), "[документ]"],
  [re("\\+?\\d[\\d\\s()-]{8,}\\d", "g"), "[номер]"],
  // Russian car plates: А123ВС 77, A123BC777.
  [
    re(
      `${NB}[АВЕКМНОРСТУХABEKMHOPCTYX]\\s?\\d{3}\\s?[АВЕКМНОРСТУХABEKMHOPCTYX]{2}\\s?\\d{2,3}${NA}`,
      "gu",
    ),
    "[госномер]",
  ],
  // Street addresses up to the next punctuation, then a stray house number.
  [
    re(
      `${NB}(?:[А-ЯЁ][а-яё]+(?:ий|ый|ой|ая|ое|ья)\\s+)?${STREET}\\s*[^\\n,;!?()]{1,40}?(?:,?\\s*(?:д\\.|дом)?\\s*\\d+[${L}]?(?:\\s*(?:к|корп\\.?|стр\\.?)\\s*\\d+)?)?(?=[\\n,;!?()]|$|\\s(?:в|at|у|около)\\s)`,
    ),
    "[адрес]",
  ],
  [
    re(`${NB}(?:д\\.|дом)\\s*№?\\s*\\d+[${L}]?(?:\\s*(?:к|корп\\.?|стр\\.?)\\s*\\d+)?${NA}`),
    "[адрес]",
  ],
  // Room / apartment / floor numbers.
  [
    re(
      `${NB}(?:кв\\.|квартир[аеуы]|номер[аеу]?|комнат[аеуы]|room|apt\\.?|apartment|suite|этаж|floor)\\s*№?\\s*\\d{1,5}${NA}`,
    ),
    "[номер комнаты]",
  ],
  // «отель Националь», «гостиница "Москва"», «hotel W Dubai».
  [
    re(
      `${NB}(?:[оО]тел[ьяюеи]|[гГ]остиниц[аеуы]|[аА]парт-?отел[ьяюеи]|[аА]партамент[ыах]*|[hH]otel|[rR]esort|[rR]esidence|[рР]езиденци[яиюе])\\s+(?:[«"'“][^»"'”\\n]{1,40}[»"'”]|(?:[A-ZА-ЯЁ0-9][\\p{L}0-9&'.-]*)(?:\\s+[A-ZА-ЯЁ0-9][\\p{L}0-9&'.-]*){0,3})`,
      "gu",
    ),
    "[отель]",
  ],
  [re(`${NB}(?:${HOTEL_NAMES.join("|")})${NA}`), "[отель]"],
  // Full names with a patronymic: «Иван Петрович», «Иванов Иван Петрович».
  [
    re(
      `${NB}(?:[А-ЯЁ][а-яё]+\\s+)?[А-ЯЁ][а-яё]+\\s+[А-ЯЁ][а-яё]+(?:ович|евич|ьич|овна|евна|ична|инична)(?:\\s+[А-ЯЁ][а-яё]+)?${NA}`,
      "gu",
    ),
    "[имя]",
  ],
];

const INTRO = re(
  `((?:меня зовут|зовут меня|моё имя|мое имя|можно просто|my name is|call me|this is)\\s+)([A-ZА-ЯЁ][\\p{L}-]+(?:\\s+[A-ZА-ЯЁ][\\p{L}-]+)?)`,
  "gu",
);

function escapeRe(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** Mask everything that identifies a person or a place (see the top of the file). */
export function redactPersonal(text: string): string {
  let out = text;
  for (const [pattern, mask] of RULES) out = out.replace(pattern, mask);
  return out;
}

/**
 * Also mask the person's own name: the words in `names` (their Telegram first
 * and last name) and a name given in an introduction («меня зовут Анна»).
 */
export function redactWithNames(text: string, names: (string | null | undefined)[] = []): string {
  let out = redactPersonal(text).replace(INTRO, (_m, lead: string) => `${lead}[имя]`);
  const words = new Set(
    names
      .flatMap((n) => (n ?? "").split(/\s+/))
      .map((w) => w.replace(/[^\p{L}-]/gu, ""))
      .filter((w) => w.length >= 3),
  );
  for (const w of words) out = out.replace(re(`${NB}${escapeRe(w)}${NA}`), "[имя]");
  return out;
}
