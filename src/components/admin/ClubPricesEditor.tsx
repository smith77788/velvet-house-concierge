import { useQuery } from "@tanstack/react-query";
import { adminClubRates } from "@/lib/admin.server";
import {
  CLUB_PRICE_PLANS,
  DEFAULT_STAR_USD,
  clubPriceKeys,
  fmtParts,
  fmtRubPrice,
  fmtThousands,
  fmtUsdPrice,
  parsePrice,
  splitStarsBy,
  syncPrices,
  type PriceRates,
  type PriceTriple,
} from "@/lib/club-price-sync";

// Closed-catalogue prices in Stars, USDT and roubles side by side. Typing one
// fills the other two by the rates, so a guest pays the same whichever way.

type Tier = "all" | "city";
type Plan = "month" | "year";
const ROWS = CLUB_PRICE_PLANS;
const keys = clubPriceKeys;

export function ClubPricesEditor({
  initData,
  values,
  onChange,
  inputClass,
}: {
  initData: () => string;
  values: Record<string, string>;
  onChange: (next: Record<string, string>) => void;
  inputClass: string;
}) {
  const rates = useQuery({
    queryKey: ["admin-club-rates"],
    queryFn: () => adminClubRates({ data: { initData: initData() } }),
    staleTime: 10 * 60_000,
  });
  const cbr = rates.data?.cbr ?? null;
  const starsMax = rates.data?.starsMax ?? 100_000;

  /** Above one Stars invoice's limit guests pay in several: say how. */
  const partsNote = (tier: Tier, plan: Plan): string | null => {
    const stars = parsePrice(triple(tier, plan).stars);
    if (!stars || stars <= starsMax) return null;
    const amounts = splitStarsBy(Math.round(stars), starsMax);
    return (
      `Больше лимита Telegram (${fmtThousands(starsMax)} ⭐ за счёт): звёздами гость заплатит ` +
      `в ${fmtParts(amounts.length)} по ~${fmtThousands(amounts[0])} ⭐, доступ откроется после последнего.`
    );
  };
  const effective: PriceRates = {
    starUsd: parsePrice(values.club_star_usd) ?? rates.data?.starUsd ?? DEFAULT_STAR_USD,
    usdRub: parsePrice(values.club_usd_rub) ?? cbr?.value ?? null,
  };

  const triple = (tier: Tier, plan: Plan): PriceTriple => {
    const k = keys(tier, plan);
    return { stars: values[k.stars] ?? "", usd: values[k.usd] ?? "", rub: values[k.rub] ?? "" };
  };

  const edit = (tier: Tier, plan: Plan, field: keyof PriceTriple, value: string) => {
    const k = keys(tier, plan);
    const next = syncPrices(field, value, triple(tier, plan), effective);
    onChange({ ...values, [k.stars]: next.stars, [k.usd]: next.usd, [k.rub]: next.rub });
  };

  /** One tap: USDT and roubles of every plan from its Stars price (the default if unset). */
  const fromStars = () => {
    const next = { ...values };
    for (const r of ROWS) {
      const k = keys(r.tier, r.plan);
      const stars = values[k.stars]?.trim() || String(r.defaultStars);
      const t = syncPrices("stars", stars, triple(r.tier, r.plan), effective);
      Object.assign(next, { [k.stars]: t.stars, [k.usd]: t.usd, [k.rub]: t.rub });
    }
    onChange(next);
  };

  const field = (
    tier: Tier,
    plan: Plan,
    name: keyof PriceTriple,
    label: string,
    placeholder: string,
  ) => (
    <label className="block min-w-0">
      <span className="block text-[11px] text-ink-muted mb-1">{label}</span>
      <input
        className={inputClass}
        inputMode="decimal"
        value={triple(tier, plan)[name]}
        placeholder={placeholder}
        onChange={(e) => edit(tier, plan, name, e.target.value)}
      />
    </label>
  );

  return (
    <div className="pt-4 border-t border-gold/10 space-y-3">
      <div>
        <p className="text-[0.75rem] font-medium text-gold">Цены закрытого каталога</p>
        <p className="mt-1 text-[11px] leading-relaxed text-ivory/50">
          Введите цену в любом поле: остальные пересчитаются по курсу, и гость заплатит одинаково
          звёздами, USDT/USDC или рублями. USD действует для USDT и USDC один к одному, Bitcoin и
          Ethereum считаются от него по текущему курсу.
        </p>
      </div>

      <div className="grid grid-cols-2 gap-3">
        <label className="block">
          <span className="block text-[0.75rem] font-medium text-gold mb-1.5">1 ⭐ = $</span>
          <input
            className={inputClass}
            inputMode="decimal"
            value={values.club_star_usd ?? ""}
            placeholder={String(rates.data?.starUsd ?? DEFAULT_STAR_USD)}
            onChange={(e) => onChange({ ...values, club_star_usd: e.target.value })}
          />
          <span className="mt-1 block text-[11px] leading-snug text-ivory/50">
            Столько Telegram платит вам за звезду ({DEFAULT_STAR_USD} $ по умолчанию).
          </span>
        </label>
        <label className="block">
          <span className="block text-[0.75rem] font-medium text-gold mb-1.5">1 $ = ₽</span>
          <input
            className={inputClass}
            inputMode="decimal"
            value={values.club_usd_rub ?? ""}
            placeholder={cbr ? String(Math.round(cbr.value * 100) / 100) : "например 82"}
            onChange={(e) => onChange({ ...values, club_usd_rub: e.target.value })}
          />
          <span className="mt-1 block text-[11px] leading-snug text-ivory/50">
            {cbr
              ? `Пусто — курс ЦБ РФ (${Math.round(cbr.value * 100) / 100} ₽ на ${cbr.date}).`
              : "Курс ЦБ РФ сейчас недоступен: укажите свой."}
          </span>
        </label>
      </div>

      <div className="space-y-3">
        {ROWS.map((r) => (
          <div key={`${r.tier}-${r.plan}`} className="rounded-2xl border border-line p-3">
            <p className="text-[0.8125rem] text-ivory mb-2">{r.label}</p>
            <div className="grid grid-cols-3 gap-2">
              {field(r.tier, r.plan, "stars", "Звёзды ⭐", String(r.defaultStars))}
              {field(
                r.tier,
                r.plan,
                "usd",
                "USDT / USDC $",
                fmtUsdPrice(r.defaultStars * effective.starUsd),
              )}
              {field(
                r.tier,
                r.plan,
                "rub",
                "Рубли ₽",
                effective.usdRub
                  ? fmtRubPrice(r.defaultStars * effective.starUsd * effective.usdRub)
                  : "₽",
              )}
            </div>
            {partsNote(r.tier, r.plan) && (
              <p className="mt-2 text-[11px] leading-snug text-gold/80">
                {partsNote(r.tier, r.plan)}
              </p>
            )}
          </div>
        ))}
      </div>

      <button
        type="button"
        onClick={fromStars}
        className="w-full min-h-11 rounded-2xl border border-gold/40 text-gold text-sm"
      >
        Пересчитать USDT и рубли от звёзд
      </button>
    </div>
  );
}
