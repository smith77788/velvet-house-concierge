// When guests write: requests by weekday and hour on the agency's clock. The
// owner sees at a glance when a manager must be on duty (and whether a night
// shift pays off), and which hours to push ads or a channel post into.

/** 7 rows (Monday … Sunday) × 24 hours of request counts. */
export type DemandGrid = number[][];

export const WEEKDAYS_RU = ["Пн", "Вт", "Ср", "Чт", "Пт", "Сб", "Вс"] as const;

export const emptyGrid = (): DemandGrid =>
  Array.from({ length: 7 }, () => Array<number>(24).fill(0));

/** Fold SQL rows (ISO weekday 1–7, hour 0–23) into the grid; stray rows are skipped. */
export function buildGrid(rows: readonly { dow: number; hour: number; n: number }[]): DemandGrid {
  const g = emptyGrid();
  for (const r of rows) {
    const d = Number(r.dow) - 1;
    const h = Number(r.hour);
    if (d >= 0 && d < 7 && h >= 0 && h < 24) g[d][h] += Number(r.n) || 0;
  }
  return g;
}

export const gridTotal = (g: DemandGrid) =>
  g.reduce((a, row) => a + row.reduce((b, n) => b + n, 0), 0);

export type PeakSlot = { day: number; from: number; to: number; n: number };

/**
 * The busiest two-hour windows of the week, non-overlapping, most requests
 * first. A window may cross midnight into the next day (Fri 23:00–01:00).
 */
export function peakSlots(g: DemandGrid, k = 3, width = 2): PeakSlot[] {
  const at = (i: number) => g[Math.floor(i / 24) % 7][i % 24];
  const windows: PeakSlot[] = [];
  for (let i = 0; i < 168; i++) {
    let n = 0;
    for (let j = 0; j < width; j++) n += at(i + j);
    if (n > 0) windows.push({ day: Math.floor(i / 24), from: i % 24, to: (i + width) % 24, n });
  }
  windows.sort((a, b) => b.n - a.n || a.day * 24 + a.from - (b.day * 24 + b.from));
  const out: PeakSlot[] = [];
  const taken = new Set<number>();
  for (const w of windows) {
    const start = w.day * 24 + w.from;
    const cells = Array.from({ length: width }, (_, j) => (start + j) % 168);
    if (cells.some((c) => taken.has(c))) continue;
    cells.forEach((c) => taken.add(c));
    out.push(w);
    if (out.length === k) break;
  }
  return out;
}

const hh = (h: number) => `${String(h).padStart(2, "0")}:00`;

/** "Пт 21:00–23:00" */
export const slotLabel = (s: PeakSlot) => `${WEEKDAYS_RU[s.day]} ${hh(s.from)}–${hh(s.to)}`;

/** Share of requests (0…1) written between `from` and `to` hours, e.g. at night. */
export function hoursShare(g: DemandGrid, from: number, to: number): number {
  const total = gridTotal(g);
  if (!total) return 0;
  let n = 0;
  for (const row of g)
    for (let h = 0; h < 24; h++)
      if (from <= to ? h >= from && h < to : h >= from || h < to) n += row[h];
  return n / total;
}

/** Manager reply time for requests written in one hour of the day (agency time). */
export type HourResponse = { hour: number; taken: number; medianMinutes: number };

/** Hours whose median reply was the slowest, with enough requests to be fair. */
export function slowestHours(rows: readonly HourResponse[], minTaken = 3, k = 3): HourResponse[] {
  return rows
    .filter((r) => r.taken >= minTaken)
    .sort((a, b) => b.medianMinutes - a.medianMinutes || a.hour - b.hour)
    .slice(0, k);
}

/** "02:00–03:00" */
export const hourLabel = (h: number) => `${hh(h)}–${hh((h + 1) % 24)}`;
