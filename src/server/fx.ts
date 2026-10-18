// The dollar in roubles, from the Central Bank of Russia's daily rates (via
// the public cbr-xml-daily.ru mirror). Used by the admin to keep the rouble
// price of the closed catalogue in step with Stars and USDT.

const TTL_MS = 60 * 60_000;
const STALE_MS = 24 * 60 * 60_000;
let cache: { at: number; value: number; date: string } | null = null;

/** Roubles per dollar and the rate's date; null when the CBR feed is unreachable. */
export async function usdRubRate(): Promise<{ value: number; date: string } | null> {
  if (cache && Date.now() - cache.at < TTL_MS) return cache;
  try {
    const res = await fetch("https://www.cbr-xml-daily.ru/daily_json.js", {
      signal: AbortSignal.timeout(4000),
      headers: { accept: "application/json" },
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const j = (await res.json()) as { Date?: string; Valute?: { USD?: { Value?: number } } };
    const value = j.Valute?.USD?.Value;
    if (!value || !(value > 0)) throw new Error("no USD rate");
    cache = { at: Date.now(), value, date: (j.Date ?? "").slice(0, 10) };
    return cache;
  } catch (e) {
    console.warn("[fx] USD/RUB rate unavailable:", (e as Error).message);
    // Yesterday's rate is fine for setting prices; older than a day, none.
    return cache && Date.now() - cache.at < STALE_MS ? cache : null;
  }
}
