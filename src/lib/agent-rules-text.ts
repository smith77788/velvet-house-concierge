import { addDays } from "./calendar";
import { DURATIONS } from "./durations";
import type { AgentRules, Duration } from "./model-agent";

// The model tells her agent the rules in her own words: «работаю пт–вс,
// только вечер и ужин, без суток; с 1 по 7 ноября в отпуске». This reader
// works without AI; a free AI model can refine it (src/server/llm.ts). Only
// what the text speaks about changes: days, formats, pause.

const DAY_WORDS: [RegExp, number][] = [
  [/понедельник|пн/, 0],
  [/вторник|вт/, 1],
  [/сред|ср/, 2],
  [/четверг|чт/, 3],
  [/пятниц|пт/, 4],
  [/суббот|сб/, 5],
  [/воскресень|вс/, 6],
];

const DURATION_WORDS: [RegExp, Duration][] = [
  [/2 ?(?:-?х )?час|два час|двух час|пару час/, "2h"],
  [/3 ?(?:-?х )?час|три час|трех час/, "3h"],
  [/вечер(?!ам)/, "evening"],
  [/ужин/, "dinner"],
  [/сут(?:ки|ок|кам)|24 ?час/, "24h"],
  [/уикенд|выходны[ех] целиком|на выходные/, "weekend"],
  [/поезд|путешеств|выезд/, "travel"],
];

const MONTHS = [
  "январ",
  "феврал",
  "март",
  "апрел",
  "ма",
  "июн",
  "июл",
  "август",
  "сентябр",
  "октябр",
  "ноябр",
  "декабр",
];

const dayIndex = (w: string): number | null => {
  for (const [re, i] of DAY_WORDS) if (re.test(w)) return i;
  return null;
};

function readDays(t: string): number[] | null {
  const days = new Set<number>();
  let spoke = false;
  if (/каждый день|ежедневно|без выходных|всю неделю/.test(t)) {
    [0, 1, 2, 3, 4, 5, 6].forEach((d) => days.add(d));
    spoke = true;
  }
  // Ranges: «пн-пт», «с понедельника по пятницу».
  const range = /(?:с )?([а-я]{2,12})\s*(?:-|–|—|по|до)\s*([а-я]{2,12})/g;
  for (const m of t.matchAll(range)) {
    const a = dayIndex(m[1]);
    const b = dayIndex(m[2]);
    if (a == null || b == null) continue;
    spoke = true;
    for (let i = a; ; i = (i + 1) % 7) {
      days.add(i);
      if (i === b) break;
    }
  }
  const add = (list: number[]) => {
    list.forEach((d) => days.add(d));
    spoke = true;
  };
  if (/будн/.test(t)) add([0, 1, 2, 3, 4]);
  if (/по выходным|в выходные|выходные дни/.test(t)) add([5, 6]);
  // Single days, unless they are the subject of «кроме …».
  const except = t.match(/кроме ([а-я ,и]+)/)?.[1] ?? "";
  for (const w of t.split(/[^а-я]+/)) {
    const i = dayIndex(w);
    if (i == null || w.length < 2 || except.split(/[^а-я]+/).includes(w)) continue;
    if (w.length === 2 || DAY_WORDS[i][0].test(w)) {
      days.add(i);
      spoke = true;
    }
  }
  if (except) {
    const drop = except
      .split(/[^а-я]+/)
      .map(dayIndex)
      .filter((x): x is number => x != null);
    if (drop.length) {
      if (!spoke) [0, 1, 2, 3, 4, 5, 6].forEach((d) => days.add(d));
      drop.forEach((d) => days.delete(d));
      spoke = true;
    }
  }
  return spoke ? [...days].sort((a, b) => a - b) : null;
}

function readDurations(t: string, current: readonly Duration[]): Duration[] | null {
  const mentioned = (s: string) => DURATION_WORDS.filter(([re]) => re.test(s)).map(([, d]) => d);
  const banned = [
    ...t.matchAll(/(?:без|не беру|не работаю на|кроме) ([а-я0-9 ,-]+?)(?=[.;]|$| и (?:без|не))/g),
  ].flatMap((m) => mentioned(m[1]));
  const only = t.match(/только ([а-я0-9 ,-]+?)(?:[.;]|$)/);
  if (only) {
    const set = mentioned(only[1]);
    if (set.length) return DURATIONS.filter((d) => set.includes(d) && !banned.includes(d));
  }
  if (banned.length) return current.filter((d) => !banned.includes(d));
  const any = mentioned(t);
  return any.length ? DURATIONS.filter((d) => any.includes(d)) : null;
}

function readPause(t: string, today: string): string | null | undefined {
  if (/снова работаю|отпуск закончил|без паузы|снять паузу/.test(t)) return null;
  if (!/отпуск|пауз|не работаю|выходной до|отдыхаю|уезжаю/.test(t)) return undefined;
  const until = t.match(/(?:до|по) (\d{1,2})(?:[./](\d{1,2})| ([а-я]+))/);
  if (until) {
    const d = Number(until[1]);
    const m = until[2] ? Number(until[2]) : MONTHS.findIndex((p) => until[3]?.startsWith(p)) + 1;
    if (d >= 1 && d <= 31 && m >= 1 && m <= 12) {
      const y = Number(today.slice(0, 4));
      const pad = (n: number) => String(n).padStart(2, "0");
      let day = `${y}-${pad(m)}-${pad(d)}`;
      if (day < today) day = `${y + 1}-${pad(m)}-${pad(d)}`;
      return day;
    }
  }
  if (/недел/.test(t)) return addDays(today, 6);
  const n = t.match(/(\d+) (?:дн|дня|дней)/);
  if (n) return addDays(today, Math.max(0, Number(n[1]) - 1));
  return undefined;
}

/** The rules after reading her words; untouched parts stay as they were. */
export function rulesFromText(text: string, current: AgentRules, today: string): AgentRules {
  const t = text.toLowerCase().replace(/ё/g, "е");
  const days = readDays(t);
  const durations = readDurations(t, current.durations);
  const pause = readPause(t, today);
  return {
    ...current,
    days: days ?? current.days,
    durations: durations ?? current.durations,
    pausedUntil: pause === undefined ? current.pausedUntil : pause,
  };
}
