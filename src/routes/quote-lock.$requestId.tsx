import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { QuoteLockPanel } from "@/components/site/QuoteLockPanel";
import { requestRoomGet } from "@/lib/request-room.server";
import { useChatAuth } from "@/lib/use-chat-auth";
import { useI18n } from "@/lib/i18n";
import { useAppBack } from "@/lib/use-app-back";
import { BRAND, localeFromSearch, type LocaleCode } from "@/lib/site";
import { PRIVATE_TITLE } from "@/lib/locales/seo";

// A guest's own price hold: private, never for search engines.
const UNAVAILABLE: Record<LocaleCode, string> = {
  ru: "Условия оплаты сейчас недоступны. Откройте ссылку из Telegram заново или обновите страницу.",
  en: "Payment terms are unavailable. Open the link from Telegram again or refresh the page.",
  ar: "شروط الدفع غير متاحة حالياً. افتح الرابط من Telegram مجددًا أو حدّث الصفحة.",
};

export const Route = createFileRoute("/quote-lock/$requestId")({
  head: ({ match }) => ({
    meta: [
      { title: `${PRIVATE_TITLE.quoteLock[localeFromSearch(match.search)]} — ${BRAND.name}` },
      { name: "robots", content: "noindex, nofollow" },
    ],
  }),
  component: QuoteLockRoute,
});

function QuoteLockRoute() {
  const { requestId } = Route.useParams();
  const { initData, ready } = useChatAuth();
  const { locale } = useI18n();
  const nav = useNavigate();
  useAppBack(() => nav({ to: "/request-room/$requestId", params: { requestId } }));
  const query = useQuery({
    queryKey: ["quote-lock-room", requestId],
    queryFn: () => requestRoomGet({ data: { initData, requestId } }),
    enabled: ready,
    retry: false,
  });

  if (!ready || query.isPending)
    return (
      <RouteShell>
        <div className="h-48 skeleton-luxe" role="status" aria-busy="true" />
      </RouteShell>
    );
  if (query.isError || !query.data?.ok)
    return (
      <RouteShell>
        <div className="rounded-xl border border-red-300/40 bg-red-50/60 p-5 text-sm text-red-900">
          {UNAVAILABLE[locale]}
        </div>
      </RouteShell>
    );

  const room = query.data.room;
  const active = room.commitments.find((commitment) => commitment.status === "active") ?? null;
  return (
    <RouteShell>
      <header>
        <p className="meta text-brand">{PRIVATE_TITLE.quoteLock[locale]}</p>
        <h1 className="mt-3 display-md text-ink">{room.snapshot.profileName}</h1>
        <p className="mt-2 text-sm text-ink-muted">
          {room.snapshot.city}
          {room.snapshot.date ? ` · ${room.snapshot.date}` : ""}
        </p>
      </header>
      <QuoteLockPanel
        requestId={requestId}
        initData={initData}
        ready={ready}
        room={room}
        active={active}
        manager={query.data.viewer === "manager"}
        locale={locale}
      />
    </RouteShell>
  );
}

function RouteShell({ children }: { children: ReactNode }) {
  // The app shell already provides <main>; a second one confuses screen readers.
  return <div className="container-luxe pt-8 pb-16">{children}</div>;
}
