/** Durable publisher limits, independent of the owner's configured slot times. */
export const AUTOPOST_MIN_GAP_MINUTES = 120;
export const AUTOPOST_MAX_LATENESS_MINUTES = 60;

/** Validate the full daily circle, including the gap across midnight. */
export function autopostTimesError(raw: string | undefined): string | null {
  if (!raw?.trim() || raw.trim() === "0") return null;
  const parts = raw.trim().split(/[\s,;]+/);
  if (parts.length > 6 || parts.some((p) => !/^(?:[01]?\d|2[0-3])[:.][0-5]\d$/.test(p)))
    return "Укажите до 6 времён по Москве через запятую, например 13:00, 19:00. «0» — отключить автопосты.";
  const times = parts
    .map((p) => {
      const [h, m] = p.split(/[:.]/).map(Number);
      return h * 60 + m;
    })
    .sort((a, b) => a - b);
  if (times.length < 2) return null;
  for (let i = 0; i < times.length; i++) {
    const next = i + 1 < times.length ? times[i + 1] : times[0] + 24 * 60;
    if (next - times[i] < AUTOPOST_MIN_GAP_MINUTES)
      return "Между автопостами нужно минимум 2 часа, в том числе через полночь. Например: 01:00, 13:00, 19:00, 22:30.";
  }
  return null;
}
