import { getSettings, setSetting } from "./db";
import { usdRubRate } from "./fx";
import { DEFAULT_STAR_USD, parsePrice, syncPrices } from "@/lib/club-price-sync";

// A Stars price set in the bot (/set club_price_month 1500) brings the USDT and
// rouble prices of the same plan along, as the admin form does.

const STAR_KEY_PLAN: Record<string, { tier: "all" | "city"; plan: "month" | "year" }> = {
  club_price_month: { tier: "all", plan: "month" },
  club_price_year: { tier: "all", plan: "year" },
  club_price_city_month: { tier: "city", plan: "month" },
  club_price_city_year: { tier: "city", plan: "year" },
};

/** Save the matching USDT and rouble prices for a Stars price; what was saved. */
export async function alignPricesToStars(
  starKey: string,
  stars: number,
): Promise<{ usd: string; rub: string | null } | null> {
  const target = STAR_KEY_PLAN[starKey];
  if (!target) return null;
  const settings = await getSettings();
  const usdRub = parsePrice(settings.club_usd_rub) ?? (await usdRubRate())?.value ?? null;
  const rates = { starUsd: parsePrice(settings.club_star_usd) ?? DEFAULT_STAR_USD, usdRub };
  const usdKey = `club_price_usd_${target.tier}_${target.plan}`;
  const rubKey = `club_price_rub_${target.tier}_${target.plan}`;
  const next = syncPrices(
    "stars",
    String(stars),
    { stars: "", usd: settings[usdKey] ?? "", rub: settings[rubKey] ?? "" },
    rates,
  );
  await setSetting(usdKey, next.usd);
  if (usdRub) await setSetting(rubKey, next.rub);
  return { usd: next.usd, rub: usdRub ? next.rub : null };
}
