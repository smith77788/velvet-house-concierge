import { useEffect, useState } from "react";
import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { SectionTitle } from "@/components/site/SectionTitle";
import { MoreLinks } from "@/components/site/MoreLinks";
import { Reveal } from "@/components/site/Reveal";
import { useI18n } from "@/lib/i18n";
import type { DictKey } from "@/lib/locales/ru";
import { haptic, isTelegram, tg, useBackButton, waitForInitData } from "@/lib/telegram";
import { seo } from "@/lib/site";
import { createClubInvoice, getClubState, requestClubAccess } from "@/lib/club.server";
import { useClosedCatalog } from "@/lib/useClosedCatalog";
import { ProfileCard } from "@/components/site/ProfileCard";
import { Lock } from "lucide-react";

export const Route = createFileRoute("/club")({
  head: () =>
    seo({
      title: "Клуб RASPUTIN — членство",
      description:
        "Платное членство в консьерж-сервисе RASPUTIN: приоритет запросов, личный консьерж и организация деталей. Оплата в Telegram Stars. 18+.",
      path: "/club",
    }),
  component: ClubPage,
});

const BENEFITS: { title: DictKey; desc: DictKey }[] = [
  { title: "club.b0.title", desc: "club.b0.desc" },
  { title: "club.b1.title", desc: "club.b1.desc" },
  { title: "club.b2.title", desc: "club.b2.desc" },
  { title: "club.b3.title", desc: "club.b3.desc" },
  { title: "club.b4.title", desc: "club.b4.desc" },
];

type Notice = { tone: "ok" | "warn"; key: DictKey } | null;

function ClubPage() {
  const { t, locale } = useI18n();
  const nav = useNavigate();
  useBackButton(() => nav({ to: "/" }));

  const [inTelegram, setInTelegram] = useState(false);
  useEffect(() => setInTelegram(isTelegram()), []);
  const [busy, setBusy] = useState<string | null>(null);
  const [notice, setNotice] = useState<Notice>(null);

  const qc = useQueryClient();
  const closed = useClosedCatalog();
  const [askState, setAskState] = useState<"idle" | "busy" | "sent" | "error">("idle");
  const askManager = async () => {
    haptic.tap();
    if (!isTelegram()) {
      setNotice({ tone: "warn", key: "club.onlyTelegram" });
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

  const { data, refetch } = useQuery({
    queryKey: ["club-state"],
    queryFn: async () => getClubState({ data: { initData: await waitForInitData(1500) } }),
    staleTime: 30_000,
  });

  const membership = data?.membership;
  const until =
    membership?.active && membership.expiresAt
      ? new Date(membership.expiresAt).toLocaleDateString(locale === "ru" ? "ru-RU" : "en-GB")
      : null;

  const buy = async (plan: string) => {
    haptic.tap();
    setNotice(null);
    const w = tg();
    if (!w?.openInvoice) {
      setNotice({ tone: "warn", key: "club.onlyTelegram" });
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
              ? "club.onlyTelegram"
              : res.reason === "unavailable"
                ? "club.unavailable"
                : "club.error",
        });
        return;
      }
      w.openInvoice(res.link, (status) => {
        if (status === "paid") {
          haptic.success();
          setNotice({ tone: "ok", key: "club.paid" });
          // The bot records the payment a moment after Telegram confirms it.
          window.setTimeout(() => {
            void refetch();
            void qc.invalidateQueries({ queryKey: ["closed-catalog"] });
          }, 1500);
        } else if (status === "pending") {
          setNotice({ tone: "ok", key: "club.pending" });
          window.setTimeout(() => void refetch(), 5000);
        } else if (status === "failed") {
          haptic.error();
          setNotice({ tone: "warn", key: "club.failed" });
        }
      });
    } catch {
      haptic.error();
      setNotice({ tone: "warn", key: "club.error" });
    } finally {
      setBusy(null);
    }
  };

  const canBuy = data?.available !== false;

  return (
    <>
      <section className="container-page pt-8 md:pt-16 pb-12 md:pb-16">
        <SectionTitle
          as="h1"
          size="xl"
          eyebrow={t("club.eyebrow")}
          title={t("club.title")}
          rule={false}
        >
          {t("club.lede")}
        </SectionTitle>
        {until && (
          <p className="mt-6 inline-flex items-center gap-2 border border-line px-4 py-2 text-[0.9375rem] text-ink">
            <span aria-hidden="true">💎</span>
            {t("club.active")} <span className="tabular-nums font-medium">{until}</span>
          </p>
        )}
      </section>

      <section className="container-page mb-14 md:mb-20" aria-labelledby="club-closed">
        <h2 id="club-closed" className="flex items-center gap-3 meta text-ink-muted mb-6">
          <Lock className="w-3.5 h-3.5" strokeWidth={1.5} aria-hidden="true" />
          {t("club.closed.title")}
          <span className="h-px flex-1 bg-line" aria-hidden="true" />
        </h2>
        {closed.data?.access ? (
          closed.data.profiles.length ? (
            <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-4 gap-x-4 md:gap-x-8 gap-y-10">
              {closed.data.profiles.map((p, i) => (
                <ProfileCard key={p.id} profile={p} index={i} />
              ))}
            </div>
          ) : (
            <p className="text-[0.9375rem] text-ink-2">{t("club.closed.empty")}</p>
          )
        ) : (
          <div className="border border-line p-6 max-w-2xl">
            <p className="text-[1.0625rem] leading-relaxed text-ink">{t("club.closed.teaser")}</p>
            {!!closed.data?.count && (
              <p className="mt-2 text-[13px] text-ink-muted">
                {t("club.closed.count")}: <span className="tabular-nums">{closed.data.count}</span>
              </p>
            )}
            <div className="mt-5 flex flex-wrap gap-3">
              <a href="#club-plans" className="btn-primary" onClick={() => haptic.tap()}>
                {t("club.buy")}
              </a>
              <button
                type="button"
                className="btn-secondary"
                disabled={askState === "busy" || askState === "sent"}
                onClick={() => void askManager()}
              >
                {t("club.ask")}
              </button>
            </div>
            {askState === "sent" && (
              <p className="mt-4 text-[0.9375rem] text-ink" aria-live="polite">
                {t("club.ask.sent")}
              </p>
            )}
            {askState === "error" && (
              <p className="mt-4 text-[0.9375rem] text-ink-2" aria-live="polite">
                {t("club.ask.error")}
              </p>
            )}
          </div>
        )}
      </section>

      <section className="container-page" aria-labelledby="club-benefits">
        <h2 id="club-benefits" className="flex items-center gap-3 meta text-ink-muted mb-2">
          {t("club.benefits")}
          <span className="h-px flex-1 bg-line" aria-hidden="true" />
        </h2>
        <ul className="grid md:grid-cols-2 gap-x-12 border-t border-line">
          {BENEFITS.map((b, i) => (
            <Reveal
              as="li"
              key={b.title}
              delay={(i % 2) * 0.06}
              className="border-b border-line py-6 md:py-8"
            >
              <h3 className="display-sm text-ink">{t(b.title)}</h3>
              <p className="mt-2 text-[0.9375rem] leading-relaxed text-ink-2 max-w-md">
                {t(b.desc)}
              </p>
            </Reveal>
          ))}
        </ul>
      </section>

      <section className="mt-16 md:mt-24 py-12 md:py-20 bg-paper-2" aria-labelledby="club-plans">
        <div className="container-page">
          <h2 id="club-plans" className="flex items-center gap-3 meta text-ink-muted">
            {t("club.plans")}
            <span className="h-px flex-1 bg-line" aria-hidden="true" />
          </h2>
          <ul className="mt-8 grid sm:grid-cols-2 gap-6 max-w-3xl">
            {(data?.plans ?? []).map((p) => (
              <li key={p.id} className="border border-line p-6 flex flex-col gap-4">
                <div>
                  <p className="serif text-[1.75rem] leading-tight text-ink">
                    {t(p.id === "year" ? "club.plan.year" : "club.plan.month")}
                  </p>
                  {p.id === "year" && (
                    <p className="mt-1 text-[13px] text-ink-muted">{t("club.plan.yearNote")}</p>
                  )}
                </div>
                <p className="numeral text-[2.25rem] leading-none text-ink tabular-nums">
                  {p.stars.toLocaleString(locale === "ru" ? "ru-RU" : "en-GB")}{" "}
                  <span aria-hidden="true">⭐</span>
                  <span className="sr-only">Telegram Stars</span>
                </p>
                <button
                  type="button"
                  className="btn-primary mt-auto"
                  disabled={!canBuy || busy !== null}
                  onClick={() => void buy(p.id)}
                >
                  {busy === p.id ? t("common.loading") : t(until ? "club.extend" : "club.buy")}
                </button>
              </li>
            ))}
          </ul>

          <div aria-live="polite" className="mt-6 max-w-3xl">
            {!canBuy && <p className="text-[0.9375rem] text-ink-muted">{t("club.unavailable")}</p>}
            {canBuy && !inTelegram && !notice && (
              <p className="text-[0.9375rem] text-ink-muted">{t("club.onlyTelegram")}</p>
            )}
            {notice && (
              <p className={`text-[0.9375rem] ${notice.tone === "ok" ? "text-ink" : "text-ink-2"}`}>
                {t(notice.key)}
              </p>
            )}
          </div>

          <p className="mt-10 max-w-2xl text-[12px] leading-relaxed text-ink-muted">
            {t("club.terms")}
          </p>
        </div>
      </section>

      <MoreLinks />
    </>
  );
}
