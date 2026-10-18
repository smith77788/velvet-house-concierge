// A private shortlist shared by link. A guest choosing between a few profiles
// often decides together with someone else (a partner, an assistant planning
// the evening). The link carries only public profile ids and a last day; it
// holds no names, contacts or anything about the sender, and it stops opening
// after that day so an old shortlist does not circulate forever.

import { addDays, isDayKey } from "./calendar";

export const SHORTLIST_MAX = 12;
export const SHORTLIST_DAYS = 7;
const ID = /^[A-Za-z0-9_-]{1,64}$/;

export type ShortlistSearch = { ids?: string; until?: string };
export type Shortlist = { ids: string[]; until: string | null; expired: boolean };

/** Unique valid ids in their order, capped. */
export function cleanIds(ids: readonly string[]): string[] {
  return [...new Set(ids.map((id) => id.trim()).filter((id) => ID.test(id)))].slice(
    0,
    SHORTLIST_MAX,
  );
}

/** Search params of a shortlist link valid through `today + days`. */
export function buildShortlistSearch(
  ids: readonly string[],
  today: string,
  days: number = SHORTLIST_DAYS,
): Required<ShortlistSearch> {
  return { ids: cleanIds(ids).join(","), until: addDays(today, days) };
}

/** Read a shortlist link. A link without a valid last day counts as expired. */
export function parseShortlist(search: ShortlistSearch, today: string): Shortlist {
  const ids = cleanIds(typeof search.ids === "string" ? search.ids.split(",") : []);
  const until = typeof search.until === "string" && isDayKey(search.until) ? search.until : null;
  return { ids, until, expired: !until || until < today };
}

export function validateShortlistSearch(search: Record<string, unknown>): ShortlistSearch {
  const out: ShortlistSearch = {};
  if (typeof search.ids === "string") out.ids = search.ids.slice(0, 1000);
  if (typeof search.until === "string") out.until = search.until.slice(0, 10);
  return out;
}
