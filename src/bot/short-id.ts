/**
 * Find a profile by the short id the bot prints (`/list` shows 8 characters).
 * A bare prefix used to pick whichever profile happened to come first, so
 * `/delete 3` could erase an unrelated profile. Now the prefix must be at
 * least 6 characters and match exactly one profile.
 */
export const SHORT_ID_MIN = 6;

export type ShortIdPick<T> =
  { ok: true; profile: T } | { ok: false; reason: "too_short" | "not_found" | "ambiguous" };

export function pickByShortId<T extends { id: string }>(all: T[], raw: string): ShortIdPick<T> {
  const short = raw.trim().toLowerCase();
  const exact = all.find((p) => p.id.toLowerCase() === short);
  if (exact) return { ok: true, profile: exact };
  if (short.length < SHORT_ID_MIN) return { ok: false, reason: "too_short" };
  const hits = all.filter((p) => p.id.toLowerCase().startsWith(short));
  if (hits.length === 1) return { ok: true, profile: hits[0] };
  return { ok: false, reason: hits.length ? "ambiguous" : "not_found" };
}

export const SHORT_ID_ERROR: Record<"too_short" | "not_found" | "ambiguous", string> = {
  too_short: `Укажите не меньше ${SHORT_ID_MIN} символов id (их показывает /list).`,
  not_found: "Анкета не найдена.",
  ambiguous: "Под этот id подходит несколько анкет. Укажите id длиннее.",
};
