import { useEffect, useMemo, useState } from "react";
import { profileCitySlugs } from "@/lib/profile-locations";
import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { Check, Lock, Star } from "lucide-react";
import { SectionTitle } from "@/components/site/SectionTitle";
import { VerifyShield } from "@/components/site/VerifyShield";
import { MoreLinks } from "@/components/site/MoreLinks";
import { ReviewsTrustStrip } from "@/components/site/ReviewsTrustStrip";
import { GiftPanel } from "@/components/site/GiftPanel";
import { ProfileCard } from "@/components/site/ProfileCard";
import { useI18n } from "@/lib/i18n";
import type { DictKey } from "@/lib/locales/ru";
import { CITIES, cityName } from "@/lib/cities";
import {
  getInitData,
  haptic,
  invoiceIsOpen,
  isTelegram,
  openExternal,
  openInvoice,
  tg,
  waitForInitData,
} from "@/lib/telegram";
import { LOCALE_REGISTRY, localeFromSearch, seo, type LocaleCode } from "@/lib/site";
import { SEO_COPY } from "@/lib/locales/seo";
import {
  createClubInvoice,
  createCryptoClubInvoice,
  getClubState,
  requestClubAccess,
  requestManualClubPayment,
  type ClubState,
} from "@/lib/club.server";
import { telegramUserCacheKey, useClosedCatalog } from "@/lib/useClosedCatalog";
import {
  MANUAL_METHOD_LABEL,
  MANUAL_PAYMENT_METHODS,
  type ManualPaymentMethod,
} from "@/lib/payment-methods";
import { fetchBotUsername } from "@/lib/catalog.server";
import { onRadioGroupKeyDown } from "@/lib/radio-group";
import { fmtParts, splitStarsBy } from "@/lib/club-price-sync";
import { isForever } from "@/lib/club-access";
import { useAppBack } from "@/lib/use-app-back";

export const Route = createFileRoute("/premium")({
  head: ({ match }) =>
    seo({ ...SEO_COPY.premium, path: "/premium", locale: localeFromSearch(match.search) }),
  component: PremiumPage,
});

type Notice = { tone: "ok" | "warn"; key: DictKey } | null;
type AccessRoute = "all" | "city" | "concierge";

/**
 * Signed in with Telegram on the website: crypto, transfer and the manager
 * request work right here; only Stars need the bot. The crypto invoice is a
 * link to tap (a tab opened after a network round trip is blocked as a pop-up).
 */
const SITE_COPY: Record<LocaleCode, { hint: string; goPay: string }> = {
  ru: {
    hint: "Криптой и переводом можно оплатить прямо здесь. Звёздами Telegram оплата проходит в боте: кнопка откроет его.",
    goPay: "Перейти к оплате",
  },
  en: {
    hint: "You can pay by crypto or transfer right here. Telegram Stars are paid in the bot: the button opens it.",
    goPay: "Go to payment",
  },
  ar: {
    hint: "يمكنك الدفع بالعملات الرقمية أو بالتحويل هنا مباشرة. الدفع بنجوم تيليجرام يتم في البوت: الزر يفتحه.",
    goPay: "الانتقال إلى الدفع",
  },
};

const ALL = "all";

function PremiumPage() {
  const { t, locale } = useI18n();
  const nav = useNavigate();
  useAppBack(() => nav({ to: "/" }));

  const [inTelegram, setInTelegram] = useState(false);
  useEffect(() => setInTelegram(isTelegram()), []);
  const [busy, setBusy] = useState<string | null>(null);
  const [manualBusy, setManualBusy] = useState<string | null>(null);
  const [manualOrder, setManualOrder] = useState<{
    orderId: string;
    code: string;
    amount: string;
    method: ManualPaymentMethod;
    details: string;
  } | null>(null);
  const [notice, setNotice] = useState<Notice>(null);
  const [askState, setAskState] = useState<"idle" | "busy" | "sent" | "error">("idle");
  // Website: the crypto invoice to open with a tap.
  const [payUrl, setPayUrl] = useState<string | null>(null);
  // What the buyer unlocks: "all" cities, or one city slug.
  const [pickedMode, setMode] = useState<"all" | "city">("all");
  const [accessRoute, setAccessRoute] = useState<AccessRoute>("all");
  const [city, setCity] = useState<string>(CITIES[0].slug);

  const closed = useClosedCatalog();
  const [sessionKey, setSessionKey] = useState(() => telegramUserCacheKey(getInitData()));
  useEffect(() => {
    let alive = true;
    void waitForInitData(5000).then((initData) => {
      if (alive) setSessionKey(telegramUserCacheKey(initData));
    });
    return () => {
      alive = false;
    };
  }, []);
  const { data, refetch } = useQuery({
    queryKey: ["club-state", sessionKey],
    queryFn: async () => getClubState({ data: { initData: await waitForInitData(5000) } }),
    staleTime: 30_000,
  });

  const refresh = () => {
    void refetch();
    // Telegram confirms the invoice before the bot receives successful_payment.
    // Refresh both the entitlement summary and the catalogue once the bot has
    // had a chance to persist the grant.
    void closed.refetch();
  };

  const dateFmt = (iso: string) =>
    new Date(iso).toLocaleDateString(LOCALE_REGISTRY[locale].dateLocale);
  const scopeName = (s: string) => (s === ALL ? t("premium.allCities") : cityName(s, locale));

  const grants = data?.access ?? [];
  // What access looked like when a payment started: once it changes, the
  // payment has landed and the guest is shown "access is open" with a way
  // straight to the profiles (they appear at the top, far above the plans).
  const grantsKey = grants.map((g) => `${g.scope}:${g.expiresAt}`).join("|");
  const [paidFrom, setPaidFrom] = useState<string | null>(null);
  const opened = paidFrom !== null && grantsKey !== paidFrom && grants.length > 0;
  const watchPayment = () => setPaidFrom((prev) => prev ?? grantsKey);
  const hasAll = grants.some((g) => g.scope === ALL);
  // Access bought forever needs nothing more: no renewal is offered for it.
  const foreverAll = grants.some((g) => g.scope === ALL && isForever(g.expiresAt));
  // All-cities access already opens every city: buying one city on top of it
  // would be paid for nothing, so such a guest is only offered the renewal.
  const mode = hasAll ? "all" : pickedMode;
  const scope = mode === "all" ? ALL : city;
  const profiles = closed.data?.profiles ?? [];
  const teasers = closed.data?.teasers ?? [];
  const stats = closed.data?.lockedStats;
  const locked = useMemo(
    () => Object.entries(closed.data?.locked ?? {}).sort((a, b) => b[1] - a[1]),
    [closed.data],
  );
  const lockedTotal = locked.reduce((n, [, c]) => n + c, 0);
  // Only cities that have private profiles (locked or already open), the
  // locked ones first: access to an empty city is nothing to sell. Until the
  // closed catalogue answers (or if it has no profiles yet) every city stays.
  const cityOptions = useMemo(() => {
    const counts = closed.data?.locked ?? {};
    const withProfiles = new Set([
      ...Object.keys(counts).filter((slug) => counts[slug] > 0),
      ...(closed.data?.profiles ?? []).flatMap((p) => profileCitySlugs(p)),
    ]);
    const list = withProfiles.size ? CITIES.filter((c) => withProfiles.has(c.slug)) : [...CITIES];
    return list.sort((a, b) => (counts[b.slug] ?? 0) - (counts[a.slug] ?? 0));
  }, [closed.data]);
  // The preselected city follows the list until the guest picks one.
  const firstOption = cityOptions[0]?.slug;
  useEffect(() => {
    if (firstOption && !cityOptions.some((c) => c.slug === city)) setCity(firstOption);
  }, [firstOption, cityOptions, city]);
  const canBuy = data?.available !== false;
  const hasCrypto = Object.values(data?.crypto ?? {}).some((tier) =>
    Object.values(tier ?? {}).some((usd) => usd > 0),
  );
  const hasRub = Object.values(data?.manual?.rub ?? {}).some((tier) =>
    Object.values(tier ?? {}).some(Boolean),
  );
  const siteSignedIn = !inTelegram && !!data?.siteSignedIn;
  const S = SITE_COPY[locale as LocaleCode] ?? SITE_COPY.en;
  const currentGrant = grants.find((g) => g.scope === scope);
  const ownedForever = foreverAll || isForever(currentGrant?.expiresAt);

  const priceOf = (plan: ClubState["plans"][number]["id"]) =>
    data ? data.prices[scope === ALL ? "all" : "city"][plan] : null;
  const num = (n: number) => n.toLocaleString(LOCALE_REGISTRY[locale].dateLocale);
  // Above Telegram's limit for one Stars payment a plan is paid in several.
  const partsNote = (stars: number | null) => {
    const max = data?.starsMax;
    if (!stars || !max || stars <= max) return null;
    const amounts = splitStarsBy(stars, max);
    return t("premium.parts")
      .replace("{parts}", locale === "ru" ? fmtParts(amounts.length) : String(amounts.length))
      .replace("{each}", num(amounts[0]))
      .replace("{max}", num(max));
  };
  const openSet = (plan: string) =>
    data?.partSets?.find((s) => s.plan === plan && s.scope === scope) ?? null;

  const scrollToPlans = () => {
    haptic.tap();
    document
      .getElementById("premium-plans")
      ?.scrollIntoView({ behavior: "smooth", block: "start" });
  };

  // Outside Telegram the buttons open the bot on the same offer instead of a dead end.
  const { data: botName } = useQuery({
    queryKey: ["bot-username"],
    queryFn: () => fetchBotUsername(),
    staleTime: Infinity,
  });
  const openBot = (): boolean => {
    if (!botName) return false;
    const start = scope === ALL ? "premium" : `premium_${scope}`;
    // openExternal, not WebApp.openTelegramLink: the SDK is loaded in a plain
    // browser too, where openTelegramLink navigates the whole site away.
    openExternal(`https://t.me/${botName}?start=${start}`);
    return true;
  };

  const openManager = (orderId?: string): boolean => {
    if (!botName) return false;
    const start = orderId ? `?start=manual_${orderId}` : "";
    openExternal(`https://t.me/${botName}${start}`);
    return true;
  };

  const askManager = async () => {
    haptic.tap();
    const initData = await waitForInitData(5000);
    if (!initData && !siteSignedIn) {
      if (!openBot()) setNotice({ tone: "warn", key: "premium.onlyTelegram" });
      return;
    }
    setAskState("busy");
    try {
      const res = await requestClubAccess({
        data: { initData, scope },
      });
      setAskState(res.ok ? "sent" : "error");
      if (res.ok) haptic.success();
      else haptic.error();
    } catch {
      setAskState("error");
      haptic.error();
    }
  };

  const selectAccessRoute = (route: AccessRoute) => {
    haptic.select();
    setAccessRoute(route);
    setAskState("idle");
    setNotice(null);
    if (route === "all") setMode("all");
    if (route === "city") setMode("city");
  };

  const continueAccessRoute = () => {
    if (accessRoute === "concierge") {
      void askManager();
      return;
    }
    scrollToPlans();
  };

  const buy = async (plan: string) => {
    // A second tap while Telegram's payment sheet is up would mint a second
    // invoice and then fail to open it ("payment error" under an open sheet).
    if (invoiceIsOpen()) return;
    haptic.tap();
    setNotice(null);
    // Telegram may inject WebApp.initData a moment after the SDK object. Do
    // not reject a valid Mini App launch before that handoff has completed.
    const initialInitData = getInitData();
    const initialWebApp = tg();
    if (!initialWebApp?.openInvoice && !initialInitData) {
      if (!openBot()) setNotice({ tone: "warn", key: "premium.onlyTelegram" });
      return;
    }
    setBusy(plan);
    try {
      const initData = initialInitData || (await waitForInitData(5000));
      const w = tg();
      if (!initData || !w?.openInvoice) {
        if (!openBot()) setNotice({ tone: "warn", key: "premium.onlyTelegram" });
        return;
      }
      const res = await createClubInvoice({
        data: { initData, plan, scope },
      });
      if (!res.ok) {
        haptic.error();
        setNotice({
          tone: "warn",
          key:
            res.reason === "unauthorized"
              ? "premium.onlyTelegram"
              : res.reason === "unavailable"
                ? "premium.unavailable"
                : "premium.error",
        });
        return;
      }
      const more = !!res.part && !!res.parts && res.part < res.parts;
      openInvoice(res.link, (status) => {
        if (status === "paid") {
          haptic.success();
          if (!more) watchPayment();
          // One of several payments: the button now continues with the next.
          setNotice({ tone: "ok", key: more ? "premium.partPaid" : "premium.paid" });
          // The bot records the payment a moment after Telegram confirms it
          // (successful_payment reaches it asynchronously): look again a few times.
          for (const ms of [1500, 4000, 9000, 20000]) window.setTimeout(refresh, ms);
        } else if (status === "pending") {
          watchPayment();
          setNotice({ tone: "ok", key: "premium.pending" });
          for (const ms of [5000, 15000, 30000]) window.setTimeout(refresh, ms);
        } else if (status === "failed") {
          haptic.error();
          setNotice({ tone: "warn", key: "premium.failed" });
        }
      });
    } catch {
      haptic.error();
      setNotice({ tone: "warn", key: "premium.error" });
    } finally {
      setBusy(null);
    }
  };

  const payCrypto = async (plan: string) => {
    haptic.tap();
    setNotice(null);
    setPayUrl(null);
    const initData = await waitForInitData(5000);
    if (!initData && !siteSignedIn) {
      if (!openBot()) setNotice({ tone: "warn", key: "premium.onlyTelegram" });
      return;
    }
    setBusy(`crypto:${plan}`);
    try {
      const res = await createCryptoClubInvoice({ data: { initData, plan, scope } });
      if (!res.ok) {
        haptic.error();
        setNotice({
          tone: "warn",
          key: res.reason === "unauthorized" ? "premium.onlyTelegram" : "premium.crypto.error",
        });
        return;
      }
      if (initData) openExternal(res.url);
      else setPayUrl(res.url);
      watchPayment();
      setNotice({ tone: "ok", key: "premium.crypto.opened" });
      // The provider confirms on-chain payments in minutes: look again a few times.
      for (const ms of [60_000, 180_000, 420_000, 900_000]) window.setTimeout(refresh, ms);
    } catch {
      haptic.error();
      setNotice({ tone: "warn", key: "premium.crypto.error" });
    } finally {
      setBusy(null);
    }
  };

  const requestManual = async (plan: string, method: ManualPaymentMethod) => {
    haptic.tap();
    setNotice(null);
    setPayUrl(null);
    const initData = await waitForInitData(5000);
    if (!initData && !siteSignedIn) {
      if (!openBot()) setNotice({ tone: "warn", key: "premium.onlyTelegram" });
      return;
    }
    const key = `${method}:${plan}`;
    setManualBusy(key);
    try {
      const res = await requestManualClubPayment({ data: { initData, plan, scope, method } });
      if (!res.ok) {
        haptic.error();
        setNotice({
          tone: "warn",
          key:
            res.reason === "not_configured"
              ? "premium.manual.notConfigured"
              : "premium.manual.error",
        });
        return;
      }
      haptic.success();
      setManualOrder({
        orderId: res.orderId,
        code: res.code,
        amount: res.amount,
        method: res.method,
        details: res.details,
      });
      watchPayment();
      setNotice({ tone: "ok", key: "premium.manual.pending" });
    } catch {
      haptic.error();
      setNotice({ tone: "warn", key: "premium.manual.error" });
    } finally {
      setManualBusy(null);
    }
  };

  const chip = (active: boolean) =>
    `min-h-11 px-4 rounded-full border text-[0.9375rem] transition-colors ${
      active ? "border-brand text-brand-2 bg-brand-tint" : "border-line text-ink-2 hover:text-ink"
    }`;

  return (
    <>
      <section className="container-page pt-8 md:pt-16 pb-10 md:pb-14">
        <SectionTitle
          as="h1"
          size="xl"
          eyebrow={t("premium.eyebrow")}
          title={t("premium.title")}
          rule={false}
        >
          {t("premium.lede")}
        </SectionTitle>
        {grants.length > 0 && (
          <div className="mt-6 inline-flex items-start gap-2 border border-line rounded-xl px-4 py-2 text-[0.9375rem] text-ink">
            <Lock className="w-4 h-4 mt-1 shrink-0" strokeWidth={1.5} aria-hidden="true" />
            <span>
              {t("premium.access")}:{" "}
              {grants.map((g, i) => (
                <span key={g.scope}>
                  {i > 0 && ", "}
                  {scopeName(g.scope)}{" "}
                  {isForever(g.expiresAt) ? (
                    <span className="font-medium">{t("premium.forever")}</span>
                  ) : (
                    <>
                      {t("premium.until")}{" "}
                      <span className="tabular-nums font-medium">{dateFmt(g.expiresAt)}</span>
                    </>
                  )}
                </span>
              ))}
            </span>
          </div>
        )}

        <div className="premium-conversion-card" aria-labelledby="premium-value-title">
          <div className="premium-conversion-copy">
            <span className="premium-conversion-eyebrow">{t("premium.value.eyebrow")}</span>
            <h2 id="premium-value-title">{t("premium.value.title")}</h2>
            <p>{t("premium.value.note")}</p>
          </div>

          <div
            className="premium-route-options"
            role="radiogroup"
            aria-label={t("premium.value.routeLabel")}
          >
            {(["all", "city", "concierge"] as const).map((route) => (
              <button
                key={route}
                type="button"
                role="radio"
                aria-checked={accessRoute === route}
                className={`premium-route-option ${accessRoute === route ? "is-selected" : ""}`}
                onClick={() => selectAccessRoute(route)}
              >
                <span className="premium-route-option-title">
                  {t(`premium.value.route.${route}.title` as DictKey)}
                </span>
                <span className="premium-route-option-note">
                  {t(`premium.value.route.${route}.note` as DictKey)}
                </span>
              </button>
            ))}
          </div>

          {/* What the guest gets, said plainly before any price or button. */}
          <ul className="premium-conversion-benefits">
            {(
              [
                "premium.value.full",
                "premium.value.instant",
                "premium.value.private",
                "premium.value.notService",
              ] as const
            ).map((k) => (
              <li key={k}>
                <Check aria-hidden="true" />
                {t(k)}
              </li>
            ))}
          </ul>

          <button
            type="button"
            className="btn-primary premium-conversion-action"
            disabled={accessRoute === "concierge" && (askState === "busy" || askState === "sent")}
            onClick={continueAccessRoute}
          >
            {t(
              accessRoute === "concierge"
                ? "premium.value.routeAction.concierge"
                : "premium.value.action",
            )}
          </button>
          {/* The manager request's own answer sits far below, next to the
              plans; without this the button only greys out and the guest
              cannot tell whether anything was sent. */}
          <div aria-live="polite" className="mt-3 text-[0.9375rem]">
            {accessRoute === "concierge" && askState === "sent" && (
              <p className="text-ink">{t("premium.ask.sent")}</p>
            )}
            {accessRoute === "concierge" && askState === "error" && (
              <p className="text-ink-2">{t("premium.ask.error")}</p>
            )}
            {accessRoute === "concierge" && askState === "idle" && notice && (
              <p className={notice.tone === "ok" ? "text-ink" : "text-ink-2"}>{t(notice.key)}</p>
            )}
          </div>
        </div>
      </section>

      {profiles.length > 0 && (
        <section
          id="premium-profiles"
          className="container-page scroll-mt-20"
          aria-label={t("premium.title")}
        >
          <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-4 gap-x-4 md:gap-x-8 gap-y-10 md:gap-y-14">
            {profiles.map((p, i) => (
              <ProfileCard key={p.id} profile={p} index={i} headingLevel="h2" />
            ))}
          </div>
        </section>
      )}

      {!hasAll && (
        <section className={`container-page ${profiles.length ? "mt-12" : ""}`}>
          {/* The vault: sealed portraits make "closed" something to see,
              not only a sentence, and lead straight to the plans. */}
          <div className={`premium-vault ${teasers.length > 0 ? "max-w-3xl" : "max-w-2xl"}`}>
            {teasers.length > 0 ? (
              <>
                {/* What the payment opens, in numbers: a buyer sees the size
                    of the catalogue before the price. */}
                {stats && stats.profiles > 0 && (
                  <dl className="mb-6 grid grid-cols-3 gap-3 max-w-xl">
                    {(
                      [
                        ["premium.stats.profiles", stats.profiles],
                        ["premium.stats.photos", stats.photos],
                        ["premium.stats.video", stats.videoChecked],
                      ] as const
                    )
                      .filter(([, n]) => n > 0)
                      .map(([k, n]) => (
                        <div
                          key={k}
                          className="flex flex-col-reverse border border-line rounded-2xl px-3 py-3"
                        >
                          <dt className="mt-1.5 text-[12px] leading-snug text-ink-muted">{t(k)}</dt>
                          <dd className="numeral text-[1.75rem] leading-none tabular-nums text-ink">
                            {num(n)}
                          </dd>
                        </div>
                      ))}
                  </dl>
                )}
                <p className="meta text-ink-muted">{t("premium.teaser.title")}</p>
                {/* The real locked profiles, sealed: age, city, height,
                    languages, never a name or a photo. */}
                <ul className="premium-vault-row is-teasers mt-3">
                  {teasers.map((p, i) => (
                    <li key={i} className="premium-vault-card is-teaser">
                      <Lock className="premium-vault-lock" strokeWidth={1.25} aria-hidden="true" />
                      {(p.top || p.isNew) && (
                        <span className="premium-vault-badge">
                          {t(p.top ? "premium.teaser.top" : "premium.teaser.new")}
                        </span>
                      )}
                      <span className="premium-vault-info">
                        <span className="serif text-[1.0625rem] leading-none text-ink tabular-nums">
                          {locale === "ru"
                            ? ruAge(p.age)
                            : t("premium.teaser.age").replace("{age}", String(p.age))}
                        </span>
                        <span className="mt-1 block truncate">
                          {cityName(p.city, locale)}
                          {p.heightCm ? ` · ${p.heightCm} ${locale === "ru" ? "см" : "cm"}` : ""}
                        </span>
                        {p.languages.length > 0 && (
                          <span className="mt-0.5 block truncate uppercase tracking-wide max-sm:hidden">
                            {p.languages.join(" · ")}
                          </span>
                        )}
                        {(!!p.photos || p.videoChecked || p.travel) && (
                          <span className="mt-1 block truncate text-brand-2">
                            {[
                              p.photos
                                ? t("premium.teaser.photos").replace("{n}", String(p.photos))
                                : null,
                              p.videoChecked ? t("premium.teaser.video") : null,
                              p.travel ? t("premium.teaser.travel") : null,
                            ]
                              .filter(Boolean)
                              .join(" · ")}
                          </span>
                        )}
                      </span>
                    </li>
                  ))}
                </ul>
              </>
            ) : (
              <div className="premium-vault-row" aria-hidden="true">
                {[0, 1, 2].map((i) => (
                  <span key={i} className="premium-vault-card">
                    <Lock strokeWidth={1.25} />
                  </span>
                ))}
              </div>
            )}
            <div className="mt-5">
              <p className="serif text-[1.25rem] md:text-[1.5rem] leading-snug text-ink text-pretty">
                {t("premium.locked")}
              </p>
              {lockedTotal > 0 && (
                <p className="mt-2 text-[13px] text-ink-muted">
                  {t("premium.lockedIn")}:{" "}
                  {locked.map(([slug], i) => (
                    <span key={slug}>
                      {i > 0 && " · "}
                      <button
                        type="button"
                        onClick={() => {
                          haptic.select();
                          setMode("city");
                          setCity(slug);
                          setAskState("idle");
                          document
                            .getElementById("premium-plans")
                            ?.scrollIntoView({ behavior: "smooth", block: "start" });
                        }}
                        className="underline decoration-line underline-offset-4 hover:text-ink"
                      >
                        {cityName(slug, locale)}
                      </button>
                    </span>
                  ))}
                </p>
              )}
            </div>
            <button
              type="button"
              onClick={scrollToPlans}
              className="btn-primary mt-5 w-full sm:w-auto"
            >
              {t("premium.buy")}
            </button>
            {teasers.length > 0 && (
              <p className="mt-4 text-[12px] leading-relaxed text-ink-muted">
                {t("premium.teaser.note")}
              </p>
            )}
          </div>
        </section>
      )}

      {/* Pay for access: all cities at once, or one city */}
      <section
        className="mt-14 md:mt-20 py-12 md:py-20 band-velvet"
        aria-labelledby="premium-plans"
      >
        <div className="container-page">
          <h2 id="premium-plans" className="flex items-center gap-3 meta text-ink-muted">
            {t(
              foreverAll ? "premium.ownedAll" : hasAll ? "premium.renewAll" : "premium.chooseScope",
            )}
            <span className="h-px flex-1 bg-line" aria-hidden="true" />
          </h2>

          {hasAll ? (
            <p className="mt-4 max-w-3xl text-[0.9375rem] text-ink-2">
              {t(foreverAll ? "premium.ownedAll.note" : "premium.renewAll.note")}
            </p>
          ) : (
            <div
              role="radiogroup"
              aria-labelledby="premium-plans"
              onKeyDown={onRadioGroupKeyDown}
              className="mt-6 grid sm:grid-cols-2 gap-3 max-w-3xl"
            >
              {(["all", "city"] as const).map((m) => (
                <button
                  key={m}
                  type="button"
                  role="radio"
                  aria-checked={mode === m}
                  tabIndex={mode === m ? 0 : -1}
                  onClick={() => {
                    haptic.select();
                    setMode(m);
                    setAskState("idle");
                  }}
                  className={`text-start p-4 rounded-2xl border transition-colors ${
                    mode === m ? "border-brand bg-brand-tint" : "border-line hover:border-gold-line"
                  }`}
                >
                  <span className="block serif text-[1.375rem] leading-tight text-ink">
                    {t(m === "all" ? "premium.allCities" : "premium.oneCity")}
                  </span>
                  <span className="mt-1 block text-[13px] text-ink-muted">
                    {t(m === "all" ? "premium.allCities.note" : "premium.oneCity.note")}
                  </span>
                </button>
              ))}
            </div>
          )}

          {mode === "city" && (
            <div className="mt-6 max-w-3xl">
              <p className="meta text-ink-muted mb-3">{t("premium.chooseCity")}</p>
              <div className="flex flex-wrap gap-2">
                {cityOptions.map((c) => {
                  return (
                    <button
                      key={c.slug}
                      type="button"
                      aria-pressed={city === c.slug}
                      onClick={() => {
                        haptic.select();
                        setCity(c.slug);
                        setAskState("idle");
                      }}
                      className={chip(city === c.slug)}
                    >
                      {cityName(c.slug, locale)}
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {ownedForever && !foreverAll && (
            <p className="mt-8 max-w-md border border-gold-line rounded-2xl bg-brand-tint p-5 text-[0.9375rem] text-ink-2">
              {t("premium.ownedCity")}
            </p>
          )}

          <ul className="mt-8 grid gap-6 max-w-md">
            {(ownedForever ? [] : (data?.plans ?? [])).map((p) => {
              const listStars = priceOf(p.id);
              // The guest's activated promo code discounts the Stars invoice.
              const promo = data?.promo ?? null;
              const stars =
                listStars && promo
                  ? Math.max(1, Math.round((listStars * (100 - promo.pct)) / 100))
                  : listStars;
              return (
                <li
                  key={p.id}
                  className="relative rounded-2xl border p-6 flex flex-col gap-4 border-gold-line bg-brand-tint shadow-[var(--shadow-glow-gold)]"
                >
                  <div>
                    <p className="meta text-ink-muted">{scopeName(scope)}</p>
                    <p className="mt-1 serif text-[1.75rem] leading-tight text-ink">
                      {t("premium.plan.forever")}
                    </p>
                    <p className="mt-1 text-[13px] text-ink-muted">
                      {t("premium.plan.foreverNote")}
                    </p>
                  </div>
                  {(() => {
                    // Crypto and roubles first; Telegram Stars is the fallback.
                    const tierKey = scope === ALL ? "all" : "city";
                    const usd = data?.crypto?.[tierKey]?.[p.id];
                    const manual = MANUAL_PAYMENT_METHODS.flatMap((method) => {
                      const amount = data?.manual?.[method]?.[tierKey]?.[p.id];
                      return amount ? [{ method, amount }] : [];
                    });
                    const rub = manual.find((m) => m.method === "rub")?.amount;
                    const fallback = !!usd || manual.length > 0;
                    const set = openSet(p.id);
                    const starsLabel = set
                      ? t("premium.partsContinue")
                          .replace("{k}", String(Math.min(set.paid + 1, set.parts)))
                          .replace("{n}", String(set.parts))
                      : fallback
                        ? `${t("premium.payStars")} · ${stars ? num(stars) : ""} ⭐`
                        : t(currentGrant ? "premium.extend" : "premium.buy");
                    const others = [
                      rub && usd ? `${num(usd)} $` : null,
                      stars ? `${num(stars)} ⭐` : null,
                    ].filter(Boolean);
                    return (
                      <>
                        <div>
                          <p className="numeral text-[2.25rem] leading-none tabular-nums inline-flex items-center gap-2.5">
                            {rub ?? (usd ? `${num(usd)} $` : null)}
                            {!rub && !usd && (
                              <>
                                {stars ? num(stars) : null}
                                <Star
                                  className="w-[0.6em] h-[0.6em] text-brand fill-current"
                                  strokeWidth={0}
                                  aria-hidden="true"
                                />
                                <span className="sr-only">Telegram Stars</span>
                              </>
                            )}
                          </p>
                          {promo && listStars ? (
                            <p className="mt-2 text-[13px] text-brand-2">
                              {t("premium.promo")
                                .replace("{code}", promo.code)
                                .replace("{pct}", String(promo.pct))}{" "}
                              <s className="text-ink-muted tabular-nums">{num(listStars)} ⭐</s>
                            </p>
                          ) : null}
                          {fallback && others.length > 0 && (
                            <p className="mt-2 text-[13px] text-ink-muted tabular-nums">
                              {others.join(" · ")}
                            </p>
                          )}
                        </div>
                        <div className="mt-auto flex flex-col gap-3">
                          {usd && (
                            <div>
                              <button
                                type="button"
                                className="btn-primary w-full"
                                disabled={busy !== null}
                                onClick={() => void payCrypto(p.id)}
                              >
                                {busy === `crypto:${p.id}`
                                  ? t("common.loading")
                                  : `${t("premium.crypto.pay")} · ${num(usd)} $`}
                              </button>
                              <p className="mt-2 text-[12px] text-ink-muted">
                                {t("premium.crypto.note")}
                              </p>
                            </div>
                          )}
                          {manual.length > 0 && (
                            <div className={usd ? "border-t border-line pt-3" : ""}>
                              <p className="text-[12px] text-ink-muted">
                                {t("premium.manual.title")}
                              </p>
                              <p className="text-[12px] text-ink-muted mb-2">
                                {t("premium.manual.note")}
                              </p>
                              <div className="flex flex-col gap-2">
                                {manual.map(({ method, amount }) => {
                                  const key = `${method}:${p.id}`;
                                  // Roubles lead when there's no online crypto payment.
                                  const lead = !usd && method === manual[0].method;
                                  return (
                                    <button
                                      key={method}
                                      type="button"
                                      className={
                                        lead
                                          ? "btn-primary w-full"
                                          : "btn-secondary w-full text-[13px]"
                                      }
                                      disabled={manualBusy !== null}
                                      onClick={() => void requestManual(p.id, method)}
                                    >
                                      {manualBusy === key
                                        ? t("common.loading")
                                        : `${method === "rub" ? t("premium.manual.rub") : method === "crypto" ? t("premium.manual.crypto") : MANUAL_METHOD_LABEL[method]} · ${amount}`}
                                    </button>
                                  );
                                })}
                              </div>
                            </div>
                          )}
                          <div className={fallback ? "border-t border-line pt-3" : ""}>
                            {fallback && (
                              <p className="text-[12px] text-ink-muted mb-2">
                                {t("premium.starsFallback")}
                              </p>
                            )}
                            <button
                              type="button"
                              className={fallback ? "btn-secondary w-full" : "btn-primary w-full"}
                              disabled={!canBuy || busy !== null}
                              onClick={() => void buy(p.id)}
                            >
                              {busy === p.id ? t("common.loading") : starsLabel}
                            </button>
                            {partsNote(stars) && (
                              <p className="mt-2 text-[12px] leading-snug text-ink-muted">
                                {partsNote(stars)}
                              </p>
                            )}
                          </div>
                        </div>
                      </>
                    );
                  })()}
                </li>
              );
            })}
          </ul>

          {manualOrder && (
            <div className="mt-6 max-w-3xl border border-line rounded-2xl p-5 text-[13px] text-ink-2">
              <p className="meta text-ink-muted">{t("premium.manual.details")}</p>
              <p className="mt-2 text-ink">
                {t("premium.manual.order")}: <code>{manualOrder.code}</code> · {manualOrder.amount}
              </p>
              <p className="mt-3 whitespace-pre-wrap leading-relaxed">{manualOrder.details}</p>
              {manualOrder.method === "rub" && (
                <p className="mt-3 text-ink">
                  {t("premium.manual.comment").replace("{code}", manualOrder.code)}
                </p>
              )}
              <p className="mt-3 text-ink-muted">{t("premium.manual.sendProof")}</p>
              <VerifyShield className="mt-3" />
              <button
                type="button"
                className="btn-secondary mt-4"
                onClick={() => {
                  haptic.tap();
                  if (!openManager(manualOrder.orderId))
                    setNotice({ tone: "warn", key: "premium.onlyTelegram" });
                }}
              >
                {t("premium.manual.openBot")}
              </button>
            </div>
          )}

          <ul className="mt-8 max-w-3xl grid sm:grid-cols-2 gap-x-8 gap-y-3 text-[0.9375rem] text-ink-2">
            {(
              [
                "premium.trust.instant",
                "premium.trust.private",
                "premium.trust.stars",
                "premium.trust.refund",
              ] as const
            ).map((k) => (
              <li key={k} className="flex gap-2.5">
                <Check
                  className="w-4 h-4 mt-1 shrink-0 text-brand"
                  strokeWidth={1.75}
                  aria-hidden="true"
                />
                <span>{t(k)}</span>
              </li>
            ))}
          </ul>

          {/* The cautious guest's real question: what will my bank, or anyone
              looking at my phone, see? Only the methods actually on offer. */}
          {!foreverAll && (
            <div className="mt-8 max-w-3xl border border-line rounded-2xl p-5">
              <h3 className="text-[0.9375rem] text-ink">{t("premium.quiet.title")}</h3>
              <ul className="mt-3 grid gap-2 text-[13px] leading-relaxed text-ink-2">
                {(
                  [
                    canBuy && "premium.quiet.stars",
                    hasCrypto && "premium.quiet.crypto",
                    hasRub && "premium.quiet.rub",
                    "premium.quiet.data",
                  ] as (DictKey | false)[]
                )
                  .filter((k): k is DictKey => !!k)
                  .map((k) => (
                    <li key={k} className="flex gap-2.5">
                      <Lock
                        className="w-3.5 h-3.5 mt-1 shrink-0 text-brand"
                        strokeWidth={1.75}
                        aria-hidden="true"
                      />
                      <span>{t(k)}</span>
                    </li>
                  ))}
              </ul>
            </div>
          )}

          {!hasAll && (
            <div className="mt-8 max-w-3xl border-t border-line pt-6">
              <h3 className="text-[0.9375rem] text-ink">{t("premium.ask.title")}</h3>
              <p className="mt-1 mb-4 text-[13px] leading-relaxed text-ink-muted">
                {t("premium.ask.note")}
              </p>
              <button
                type="button"
                className="btn-secondary"
                disabled={askState === "busy" || askState === "sent"}
                onClick={() => void askManager()}
              >
                {t("premium.ask")}
              </button>
            </div>
          )}

          <div aria-live="polite" className="mt-6 max-w-3xl space-y-2 text-[0.9375rem]">
            {!canBuy && <p className="text-ink-muted">{t("premium.unavailable")}</p>}
            {canBuy && !inTelegram && !notice && (
              <p className="text-ink-muted">{siteSignedIn ? S.hint : t("premium.onlyTelegram")}</p>
            )}
            {opened ? (
              <div className="border border-gold-line rounded-2xl bg-brand-tint p-5">
                <p className="serif text-[1.375rem] leading-tight text-ink">
                  {t("premium.opened.title")}
                </p>
                <p className="mt-1 text-[13px] text-ink-2">{t("premium.opened.note")}</p>
                <button
                  type="button"
                  className="btn-primary mt-4 w-full sm:w-auto"
                  onClick={() => {
                    haptic.tap();
                    document
                      .getElementById("premium-profiles")
                      ?.scrollIntoView({ behavior: "smooth", block: "start" });
                  }}
                >
                  {t("premium.opened.action")}
                </button>
              </div>
            ) : (
              notice && (
                <p className={notice.tone === "ok" ? "text-ink" : "text-ink-2"}>{t(notice.key)}</p>
              )
            )}
            {payUrl && !opened && (
              <a
                href={payUrl}
                target="_blank"
                rel="noopener noreferrer"
                onClick={() => haptic.tap()}
                className="btn-primary"
              >
                {S.goPay}
              </a>
            )}
            {askState === "sent" && <p className="text-ink">{t("premium.ask.sent")}</p>}
            {askState === "error" && <p className="text-ink-2">{t("premium.ask.error")}</p>}
          </div>

          <ReviewsTrustStrip className="mt-10 max-w-3xl" />

          <p className="mt-10 max-w-2xl text-[12px] leading-relaxed text-ink-muted">
            {t("premium.terms")}
          </p>
        </div>
      </section>

      <GiftPanel />

      <MoreLinks />
    </>
  );
}

/** «21 год», «23 года», «25 лет». */
function ruAge(n: number): string {
  const d = n % 10;
  const dd = n % 100;
  const word =
    d === 1 && dd !== 11 ? "год" : d >= 2 && d <= 4 && (dd < 12 || dd > 14) ? "года" : "лет";
  return `${n} ${word}`;
}
