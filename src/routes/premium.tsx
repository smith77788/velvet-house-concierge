import { useEffect, useState } from "react";
import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Lock, Star } from "lucide-react";
import { SectionTitle } from "@/components/site/SectionTitle";
import { MoreLinks } from "@/components/site/MoreLinks";
import { ProfileCard } from "@/components/site/ProfileCard";
import { useI18n } from "@/lib/i18n";
import type { DictKey } from "@/lib/locales/ru";
import { haptic, isTelegram, tg, useBackButton, waitForInitData } from "@/lib/telegram";
import { seo } from "@/lib/site";
import { createClubInvoice, getClubState, requestClubAccess } from "@/lib/club.server";
import { useClosedCatalog } from "@/lib/useClosedCatalog";

export const Route = createFileRoute("/premium")({
  head: () =>
    seo({
      title: "Закрытый каталог",
      description:
        "Платный раздел RASPUTIN: анкеты ТОП-моделей, медийных личностей и блогеров, которых нет в открытом каталоге. Доступ после оплаты в приложении или через менеджера. 18+.",
      path: "/premium",
    }),
  component: PremiumPage,
});

type Notice = { tone: "ok" | "warn"; key: DictKey } | null;

function PremiumPage() {
  const { t, locale } = useI18n();
  const nav = useNavigate();
  const qc = useQueryClient();
  useBackButton(() => nav({ to: "/" }));

  const [inTelegram, setInTelegram] = useState(false);
  useEffect(() => setInTelegram(isTelegram()), []);
  const [busy, setBusy] = useState<string | null>(null);
  const [notice, setNotice] = useState<Notice>(null);
  const [askState, setAskState] = useState<"idle" | "busy" | "sent" | "error">("idle");

  const closed = useClosedCatalog();
  const { data, refetch } = useQuery({
    queryKey: ["club-state"],
    queryFn: async () => getClubState({ data: { initData: await waitForInitData(1500) } }),
    staleTime: 30_000,
  });

  const refresh = () => {
    void refetch();
    void qc.invalidateQueries({ queryKey: ["closed-catalog"] });
  };

  const membership = data?.membership;
  const until =
    membership?.active && membership.expiresAt
      ? new Date(membership.expiresAt).toLocaleDateString(locale === "ru" ? "ru-RU" : "en-GB")
      : null;
  const hasAccess = !!closed.data?.access;
  const canBuy = data?.available !== false;

  const askManager = async () => {
    haptic.tap();
    if (!isTelegram()) {
      setNotice({ tone: "warn", key: "premium.onlyTelegram" });
      return;
    }
    setAskState("busy");
    try {
      const res = await requestClubAccess({ data: { initData: await waitForInitData(1500) } });
      setAskState(res.ok ? "sent" : "error");
      if (res.ok) haptic.success();
      else haptic.error();
    } catch {
      setAskState("error");
      haptic.error();
    }
  };

  const buy = async (plan: string) => {
    haptic.tap();
    setNotice(null);
    const w = tg();
    if (!w?.openInvoice) {
      setNotice({ tone: "warn", key: "premium.onlyTelegram" });
      return;
    }
    setBusy(plan);
    try {
      const res = await createClubInvoice({
        data: { initData: await waitForInitData(1500), plan },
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
      w.openInvoice(res.link, (status) => {
        if (status === "paid") {
          haptic.success();
          setNotice({ tone: "ok", key: "premium.paid" });
          // The bot records the payment a moment after Telegram confirms it.
          window.setTimeout(refresh, 1500);
        } else if (status === "pending") {
          setNotice({ tone: "ok", key: "premium.pending" });
          window.setTimeout(refresh, 5000);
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
        {until && (
          <p className="mt-6 inline-flex items-center gap-2 border border-line px-4 py-2 text-[0.9375rem] text-ink">
            <Lock className="w-4 h-4" strokeWidth={1.5} aria-hidden="true" />
            {t("premium.active")} <span className="tabular-nums font-medium">{until}</span>
          </p>
        )}
      </section>

      {hasAccess && closed.data?.access && (
        <section className="container-page" aria-label={t("premium.title")}>
          {closed.data.profiles.length ? (
            <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-4 gap-x-4 md:gap-x-8 gap-y-10 md:gap-y-14">
              {closed.data.profiles.map((p, i) => (
                <ProfileCard key={p.id} profile={p} index={i} headingLevel="h2" />
              ))}
            </div>
          ) : (
            <p className="text-[0.9375rem] text-ink-2">{t("premium.empty")}</p>
          )}
        </section>
      )}

      {!hasAccess && (
        <section className="container-page">
          <div className="border border-line p-6 max-w-2xl flex gap-4">
            <Lock
              className="w-5 h-5 shrink-0 mt-0.5 text-ink-muted"
              strokeWidth={1.25}
              aria-hidden="true"
            />
            <div>
              <p className="text-[1.0625rem] leading-relaxed text-ink">{t("premium.locked")}</p>
              {!!(closed.data && !closed.data.access && closed.data.count) && (
                <p className="mt-2 text-[13px] text-ink-muted">
                  {t("premium.count")}: <span className="tabular-nums">{closed.data.count}</span>
                </p>
              )}
            </div>
          </div>
        </section>
      )}

      {/* Pay for access (or extend it) */}
      <section className="mt-14 md:mt-20 py-12 md:py-20 bg-paper-2" aria-labelledby="premium-plans">
        <div className="container-page">
          <h2 id="premium-plans" className="flex items-center gap-3 meta text-ink-muted">
            {t(hasAccess ? "premium.extend" : "premium.plans")}
            <span className="h-px flex-1 bg-line" aria-hidden="true" />
          </h2>
          <ul className="mt-8 grid sm:grid-cols-2 gap-6 max-w-3xl">
            {(data?.plans ?? []).map((p) => (
              <li key={p.id} className="border border-line p-6 flex flex-col gap-4">
                <div>
                  <p className="serif text-[1.75rem] leading-tight text-ink">
                    {t(p.id === "year" ? "premium.plan.year" : "premium.plan.month")}
                  </p>
                  {p.id === "year" && (
                    <p className="mt-1 text-[13px] text-ink-muted">{t("premium.plan.yearNote")}</p>
                  )}
                </div>
                <p className="numeral text-[2.25rem] leading-none text-ink tabular-nums inline-flex items-center gap-2.5">
                  {p.stars.toLocaleString(locale === "ru" ? "ru-RU" : "en-GB")}
                  <Star
                    className="w-[0.6em] h-[0.6em] text-brand fill-current"
                    strokeWidth={0}
                    aria-hidden="true"
                  />
                  <span className="sr-only">Telegram Stars</span>
                </p>
                <button
                  type="button"
                  className="btn-primary mt-auto"
                  disabled={!canBuy || busy !== null}
                  onClick={() => void buy(p.id)}
                >
                  {busy === p.id
                    ? t("common.loading")
                    : t(until ? "premium.extend" : "premium.buy")}
                </button>
              </li>
            ))}
          </ul>

          {!hasAccess && (
            <div className="mt-6 max-w-3xl">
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
              <p className="text-ink-muted">{t("premium.onlyTelegram")}</p>
            )}
            {notice && (
              <p className={notice.tone === "ok" ? "text-ink" : "text-ink-2"}>{t(notice.key)}</p>
            )}
            {askState === "sent" && <p className="text-ink">{t("premium.ask.sent")}</p>}
            {askState === "error" && <p className="text-ink-2">{t("premium.ask.error")}</p>}
          </div>

          <p className="mt-10 max-w-2xl text-[12px] leading-relaxed text-ink-muted">
            {t("premium.terms")}
          </p>
        </div>
      </section>

      <MoreLinks />
    </>
  );
}
