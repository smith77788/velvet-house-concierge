import { useEffect, useState } from "react";
import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { Check, Copy, Share2 } from "lucide-react";
import { toast } from "@/lib/toast";
import { SectionTitle } from "@/components/site/SectionTitle";
import { MoreLinks } from "@/components/site/MoreLinks";
import { useI18n } from "@/lib/i18n";
import { haptic, isTelegram, openExternal, waitForInitData } from "@/lib/telegram";
import { localeFromSearch, seo } from "@/lib/site";
import { SEO_COPY } from "@/lib/locales/seo";
import { getLoyaltyPage, type LadderStep } from "@/lib/loyalty.server";
import type { LoyaltyState } from "@/server/loyalty";
import { useAppBack } from "@/lib/use-app-back";

// Guest privileges: the public ladder of statuses and, inside Telegram, the
// guest's own status, progress and personal invitation link.

export const Route = createFileRoute("/privileges")({
  head: ({ match }) =>
    seo({ ...SEO_COPY.privileges, path: "/privileges", locale: localeFromSearch(match.search) }),
  component: PrivilegesPage,
});

function PrivilegesPage() {
  const { t, locale } = useI18n();
  const nav = useNavigate();
  useAppBack(() => nav({ to: "/" }));
  const [inTelegram, setInTelegram] = useState(false);
  useEffect(() => setInTelegram(isTelegram()), []);

  const { data, isLoading } = useQuery({
    queryKey: ["loyalty", locale],
    queryFn: async () =>
      getLoyaltyPage({ data: { initData: await waitForInitData(1500), locale } }),
    staleTime: 30_000,
  });

  const me = data?.me.ok ? data.me : null;
  const ladder = data?.ladder ?? [];

  return (
    <>
      <section className="container-page pt-8 md:pt-16 pb-10 md:pb-14">
        <SectionTitle
          as="h1"
          size="xl"
          eyebrow={t("priv.eyebrow")}
          title={t("priv.title")}
          rule={false}
        >
          {t("priv.lede")}
        </SectionTitle>
      </section>

      {me && <MyStatus state={me.state} link={me.link} ladder={ladder} />}

      {!me &&
        !isLoading &&
        data &&
        ((data.me.ok === false && data.me.reason === "unavailable" && inTelegram) || data.bot) && (
          <section className="container-page mb-12">
            {data.me.ok === false && data.me.reason === "unavailable" && inTelegram ? (
              <p className="text-ink-muted">{t("priv.unavailable")}</p>
            ) : (
              data.bot && (
                <a
                  href={`https://t.me/${data.bot}?start=bonus`}
                  target="_blank"
                  rel="noopener noreferrer"
                  onClick={(e) => {
                    haptic.tap();
                    // Inside Telegram a t.me link must go through openTelegramLink.
                    e.preventDefault();
                    openExternal(e.currentTarget.href);
                  }}
                  className="btn-primary"
                >
                  {t("priv.openTg")}
                </a>
              )
            )}
          </section>
        )}

      {ladder.length > 0 && (
        <section className="container-page" aria-labelledby="priv-ladder">
          <h2 id="priv-ladder" className="meta text-ink-muted mb-6">
            {t("priv.ladder")}
          </h2>
          <ol className="grid gap-px bg-line border border-line rounded-2xl overflow-hidden sm:grid-cols-2 lg:grid-cols-4">
            {ladder.map((l) => {
              const current = me?.state.level === l.id;
              return (
                <li
                  key={l.id}
                  className={`bg-paper p-6 ${current ? "outline outline-1 outline-ink -outline-offset-1" : ""}`}
                >
                  <div className="flex items-baseline justify-between gap-3">
                    <span className="serif text-[1.75rem] leading-none text-ink">{l.name}</span>
                    {current && <span className="meta text-ink">{t("priv.current")}</span>}
                  </div>
                  <p className="mt-2 text-[0.8125rem] text-ink-muted">
                    {l.min === 0
                      ? t("priv.start")
                      : t(isOne(l.min, locale) ? "priv.fromOne" : "priv.fromMany").replace(
                          "{n}",
                          String(l.min),
                        )}
                  </p>
                  <p className="mt-4 text-[0.9375rem] leading-relaxed text-ink-2">{l.perks}</p>
                </li>
              );
            })}
          </ol>
          <p className="mt-6 max-w-2xl text-[0.8125rem] leading-relaxed text-ink-muted">
            {t("priv.note")}
          </p>
        </section>
      )}

      <MoreLinks />
    </>
  );
}

/** Singular noun form after "from N": 1, 21, 31… in Russian, 1 elsewhere. */
function isOne(n: number, locale: string): boolean {
  if (locale === "ru") return n % 10 === 1 && n % 100 !== 11;
  return n === 1;
}

function MyStatus({
  state,
  link,
  ladder,
}: {
  state: LoyaltyState;
  link: string | null;
  ladder: LadderStep[];
}) {
  const { t } = useI18n();
  const [copied, setCopied] = useState(false);
  const cur = ladder.find((l) => l.id === state.level);
  const nextMin = state.next ? state.score + state.next.need : null;
  const from = cur?.min ?? 0;
  const progress = nextMin === null ? 1 : (state.score - from) / Math.max(1, nextMin - from);

  const share = () => {
    if (!link) return;
    haptic.tap();
    // In a plain browser the SDK's openTelegramLink would navigate the site away.
    openExternal(`https://t.me/share/url?url=${encodeURIComponent(link)}`);
  };
  const copy = async () => {
    if (!link) return;
    try {
      await navigator.clipboard.writeText(link);
      haptic.success();
      setCopied(true);
      toast(t("priv.copied"));
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      haptic.error();
    }
  };

  return (
    <section className="container-page mb-12 md:mb-16">
      <div className="border border-line rounded-2xl p-6 md:p-8 grid gap-8 md:grid-cols-2">
        <div>
          <div className="meta text-ink-muted">{t("priv.your")}</div>
          <div className="serif mt-2 text-[3rem] leading-none text-ink">{state.levelName}</div>
          <div
            className="mt-6 h-px bg-line relative"
            role="progressbar"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={Math.round(progress * 100)}
          >
            <div
              className="absolute inset-y-0 start-0 bg-ink h-[2px] -top-[0.5px]"
              style={{ width: `${Math.min(100, Math.max(4, progress * 100))}%` }}
            />
          </div>
          <p className="mt-3 text-[0.9375rem] text-ink-2">
            {state.next
              ? t("priv.toNext")
                  .replace("{name}", state.next.name)
                  .replace("{n}", String(state.next.need))
              : t("priv.top")}
          </p>
          <dl className="mt-6 grid grid-cols-2 gap-4 text-[0.9375rem]">
            <div>
              <dt className="text-ink-muted text-[0.8125rem]">{t("priv.visits")}</dt>
              <dd className="mt-1 tabular-nums text-ink text-[1.25rem]">{state.visits}</dd>
            </div>
            <div>
              <dt className="text-ink-muted text-[0.8125rem]">{t("priv.referrals")}</dt>
              <dd className="mt-1 tabular-nums text-ink text-[1.25rem]">{state.referrals}</dd>
            </div>
          </dl>
          <p className="mt-6 text-[0.9375rem] leading-relaxed text-ink">{state.perks}</p>
        </div>

        {link && (
          <div className="md:border-s md:border-line md:ps-8">
            <h2 className="serif text-[1.5rem] leading-tight text-ink">{t("priv.invite")}</h2>
            <p className="mt-3 text-[0.9375rem] leading-relaxed text-ink-2">
              {t("priv.inviteLede")}
            </p>
            <div
              className="mt-5 border border-line rounded-xl px-3 py-2 text-[0.875rem] text-ink-2 break-all select-all"
              dir="ltr"
            >
              {link}
            </div>
            <div className="mt-4 flex flex-wrap gap-3">
              <button type="button" onClick={share} className="btn-primary">
                <Share2 className="w-4 h-4" strokeWidth={1.5} aria-hidden="true" />
                {t("priv.share")}
              </button>
              <button type="button" onClick={copy} className="btn-secondary">
                {copied ? (
                  <Check className="w-4 h-4" strokeWidth={1.5} aria-hidden="true" />
                ) : (
                  <Copy className="w-4 h-4" strokeWidth={1.5} aria-hidden="true" />
                )}
                {t("priv.copy")}
              </button>
            </div>
          </div>
        )}
      </div>
    </section>
  );
}
