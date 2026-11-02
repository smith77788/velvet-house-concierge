import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { LockKeyhole, ShieldCheck } from "lucide-react";
import { curatedCollectionGet } from "@/lib/curated-collections.server";
import { getInitData } from "@/lib/telegram";
import { useAppBack } from "@/lib/use-app-back";
import { useI18n } from "@/lib/i18n";
import { BRAND, localeFromSearch } from "@/lib/site";
import { PRIVATE_TITLE } from "@/lib/locales/seo";
import { cityName } from "@/lib/cities";

export const Route = createFileRoute("/drop")({
  validateSearch: (search: Record<string, unknown>) => ({
    token: typeof search.token === "string" ? search.token : "",
  }),
  head: ({ match }) => ({
    meta: [
      { title: `${PRIVATE_TITLE.drop[localeFromSearch(match.search)]} — ${BRAND.name}` },
      { name: "robots", content: "noindex, nofollow" },
    ],
  }),
  component: DropPage,
});

function DropPage() {
  const { t, locale, formatDate } = useI18n();
  const search = Route.useSearch();
  const nav = useNavigate();
  // Opened from a bot message: no tab bar here, so Back leads to the catalogue.
  useAppBack(() => nav({ to: "/profiles" }));
  // Real tokens are 20–80 characters (server validator); a truncated or mangled
  // link is shown as unavailable at once instead of a request that must fail.
  const validToken = search.token.length >= 20 && search.token.length <= 80;
  const query = useQuery({
    queryKey: ["curated-drop", search.token],
    queryFn: () => curatedCollectionGet({ data: { token: search.token, initData: getInitData() } }),
    enabled: validToken,
    retry: false,
  });
  if (!validToken || query.isError || (!query.isPending && !query.data))
    return (
      <div className="container-page py-16">
        <p className="meta text-brand">{t("drop.eyebrow")}</p>
        <h1 className="mt-3 display-md text-ink">{t("drop.unavailableTitle")}</h1>
        <p className="mt-3 max-w-xl text-ink-muted">{t("drop.unavailableDesc")}</p>
        <div className="mt-6 flex flex-wrap gap-3">
          <Link className="btn-primary" to="/contact">
            {t("drop.contact")}
          </Link>
          <Link className="btn-secondary" to="/profiles">
            {t("cta.catalog")}
          </Link>
        </div>
      </div>
    );
  if (query.isPending)
    return (
      <div className="container-page py-16 text-ink-muted" role="status">
        {t("drop.loading")}
      </div>
    );
  const drop = query.data!;
  const locked = drop.access !== "granted";
  const expires = new Date(drop.expiresAt);
  return (
    <div className="container-page py-10 pb-20">
      <p className="meta text-brand">{t("drop.eyebrow")}</p>
      <h1 className="mt-3 display-md text-ink [overflow-wrap:anywhere]">{drop.title}</h1>
      <p className="mt-3 max-w-xl text-ink-2 [overflow-wrap:anywhere]">
        {drop.description || t("drop.defaultDesc")}
      </p>
      {!Number.isNaN(expires.getTime()) && (
        <p className="mt-2 text-xs text-ink-muted">
          {t("drop.until").replace(
            "{date}",
            formatDate(expires, {
              day: "numeric",
              month: "long",
              hour: "2-digit",
              minute: "2-digit",
            }),
          )}
        </p>
      )}
      {locked ? (
        <section className="mt-8 max-w-xl border border-gold-line rounded-2xl bg-gold/5 p-5">
          <LockKeyhole className="h-6 w-6 text-gold" aria-hidden="true" />
          <h2 className="mt-3 text-lg font-medium text-ink">{t("drop.lockedTitle")}</h2>
          <p className="mt-2 text-sm leading-relaxed text-ink-2">{t("drop.lockedDesc")}</p>
          <Link className="btn-primary mt-5" to="/contact">
            {t("drop.contact")}
          </Link>
        </section>
      ) : drop.profiles.length === 0 ? (
        <p className="mt-8 max-w-xl text-ink-muted">{t("drop.empty")}</p>
      ) : (
        <>
          <ul className="mt-8 grid grid-cols-2 gap-3 sm:grid-cols-3">
            {drop.profiles.map((profile) => (
              <li key={profile.id}>
                <Link
                  to="/profiles/$id"
                  params={{ id: profile.id }}
                  className="block h-full border border-line rounded-2xl bg-paper-2 p-4 transition hover:border-brand/50"
                >
                  <ShieldCheck className="h-4 w-4 text-brand" aria-hidden="true" />
                  <p className="mt-3 font-medium text-ink [overflow-wrap:anywhere]">
                    {profile.name}
                  </p>
                  <p className="mt-1 text-xs text-ink-muted">
                    {cityName(profile.citySlug, locale)}
                  </p>
                </Link>
              </li>
            ))}
          </ul>
          <p className="mt-6 text-xs text-ink-muted">{t("drop.serverNote")}</p>
        </>
      )}
    </div>
  );
}
