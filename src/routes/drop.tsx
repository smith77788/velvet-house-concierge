import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { LockKeyhole, ShieldCheck } from "lucide-react";
import { curatedCollectionGet } from "@/lib/curated-collections.server";
import { getInitData } from "@/lib/telegram";
import { useAppBack } from "@/lib/use-app-back";
import { useI18n } from "@/lib/i18n";
import { BRAND, localeFromSearch } from "@/lib/site";
import { PRIVATE_TITLE } from "@/lib/locales/seo";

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
  const { locale } = useI18n();
  const search = Route.useSearch();
  const nav = useNavigate();
  // Opened from a bot message: no tab bar here, so Back leads to the catalogue.
  useAppBack(() => nav({ to: "/profiles" }));
  const query = useQuery({
    queryKey: ["curated-drop", search.token],
    queryFn: () => curatedCollectionGet({ data: { token: search.token, initData: getInitData() } }),
    enabled: search.token.length > 0,
    retry: false,
  });
  if (!search.token || query.isError || (!query.isPending && !query.data))
    return (
      <div className="container-page py-16">
        <h1 className="display-md text-ink">Подборка недоступна</h1>
        <p className="mt-3 text-ink-muted">Ссылка неверна или срок действия закончился.</p>
      </div>
    );
  if (query.isPending)
    return <div className="container-page py-16 text-ink-muted">Открываем приватную подборку…</div>;
  const drop = query.data!;
  const locked = drop.access !== "granted";
  return (
    <div className="container-page py-10 pb-20">
      <p className="meta text-brand">PRIVATE DROP</p>
      <h1 className="mt-3 display-md text-ink">{drop.title}</h1>
      <p className="mt-3 max-w-xl text-ink-2">
        {drop.description || "Персональная подборка от concierge."}
      </p>
      <p className="mt-2 text-xs text-ink-muted">
        Доступ до {new Date(drop.expiresAt).toLocaleString(locale)}
      </p>
      {locked ? (
        <section className="mt-8 max-w-xl border border-gold-line bg-gold/5 p-5">
          <LockKeyhole className="h-6 w-6 text-gold" aria-hidden="true" />
          <h2 className="mt-3 text-lg font-medium text-ink">Подборка закрыта</h2>
          <p className="mt-2 text-sm leading-relaxed text-ink-2">
            Нужен активный доступ или персональное приглашение. Напишите concierge, чтобы открыть
            этот drop.
          </p>
          <Link className="btn-primary mt-5" to="/contact">
            Связаться с concierge
          </Link>
        </section>
      ) : (
        <>
          <div className="mt-8 grid grid-cols-2 gap-3 sm:grid-cols-3">
            {drop.profiles.map((profile) => (
              <Link
                key={profile.id}
                to="/profiles/$id"
                params={{ id: profile.id }}
                className="border border-line bg-paper-2 p-4 transition hover:border-brand/50"
              >
                <ShieldCheck className="h-4 w-4 text-brand" aria-hidden="true" />
                <p className="mt-3 font-medium text-ink">{profile.name}</p>
                <p className="mt-1 text-xs text-ink-muted">{profile.citySlug}</p>
              </Link>
            ))}
          </div>
          <p className="mt-6 text-xs text-ink-muted">
            Проверка доступа выполняется на сервере; ссылка не раскрывает анкеты до авторизации.
          </p>
        </>
      )}
    </div>
  );
}
