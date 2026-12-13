import { createFileRoute, Link } from "@tanstack/react-router";
import { MessageCircle } from "lucide-react";
import { useQuery } from "@tanstack/react-query";
import { appChatList } from "@/lib/model-chat.server";
import { appChatListKey, useManagerChatSummary } from "@/lib/use-chat-unread";
import { MANAGER_CHAT_TEXT } from "@/lib/manager-chat-text";
import { ManagerChatCard } from "@/components/site/ManagerChatCard";
import { haptic } from "@/lib/telegram";
import { chatTime, useChatAuth } from "@/lib/use-chat-auth";
import { useI18n } from "@/lib/i18n";
import { BRAND, localeFromSearch } from "@/lib/site";
import { CHAT_TEXT, systemNoteText } from "@/lib/chat-text";
import { PremiumAccessPromo } from "@/components/site/PremiumAccessPromo";

// In-app list of the person's anonymous chats with models (as a client) and
// with clients (as a model or agency). The same conversations live in the bot.

export const Route = createFileRoute("/chats/")({
  head: ({ match }) => ({
    meta: [
      { title: `${CHAT_TEXT[localeFromSearch(match.search)].title} — ${BRAND.name}` },
      { name: "robots", content: "noindex, nofollow" },
    ],
  }),
  component: ChatsPage,
});

function ChatsPage() {
  const { locale } = useI18n();
  const T = CHAT_TEXT[locale];
  const { initData, ready } = useChatAuth();
  const q = useQuery({
    queryKey: appChatListKey(initData),
    queryFn: () => appChatList({ data: { initData } }),
    enabled: ready,
    refetchInterval: 10_000,
  });
  const manager = useManagerChatSummary({ initData, ready });

  return (
    <section className="container-narrow pt-10 md:pt-20 pb-20">
      <p className="meta text-ink-muted">{T.eyebrow}</p>
      <h1 className="mt-5 display-lg text-ink">{T.title}</h1>
      <p className="mt-5 lede max-w-xl">{T.lede}</p>
      {!ready || q.isPending ? (
        <div className="mt-10 space-y-3" role="status" aria-busy="true">
          <div className="h-5 w-48 skeleton-luxe" aria-hidden="true" />
          <div className="h-3 w-64 max-w-full skeleton-luxe" aria-hidden="true" />
        </div>
      ) : q.isError && !q.data ? (
        // A failed load is a connection problem: never ask to sign in again for it.
        <div className="mt-10 border border-line rounded-2xl bg-paper-2/40 p-6" role="alert">
          <p className="text-[0.9375rem] leading-relaxed text-ink-2 max-w-md">{T.loadError}</p>
          <button
            type="button"
            onClick={() => {
              haptic.tap();
              void q.refetch();
            }}
            disabled={q.isFetching}
            className="btn-secondary btn-compact mt-5"
          >
            {T.retry}
          </button>
        </div>
      ) : !q.data?.signedIn ? (
        <div className="mt-10 border border-line rounded-2xl bg-paper-2/40 p-6">
          <p className="text-[0.9375rem] leading-relaxed text-ink-2 max-w-md">{T.signin}</p>
          <Link to="/me" className="btn-secondary btn-compact mt-5">
            {T.signinCta}
          </Link>
        </div>
      ) : (
        <>
          {manager.isPending ? (
            <div className="mt-8 h-32 skeleton-luxe" aria-busy="true" />
          ) : manager.isError ? (
            <div className="mt-8 border border-line rounded-2xl p-4" role="alert">
              <p>{MANAGER_CHAT_TEXT[locale].error}</p>
              <button
                className="btn-secondary btn-compact mt-3"
                onClick={() => void manager.refetch()}
              >
                {MANAGER_CHAT_TEXT[locale].retry}
              </button>
            </div>
          ) : manager.data?.signedIn ? (
            <ManagerChatCard data={manager.data} locale={locale} />
          ) : null}
          {q.data.chats.length === 0 ? (
            <div className="mt-10 border border-line rounded-2xl bg-paper-2/40 p-6">
              <span className="grid h-11 w-11 place-items-center rounded-full border border-gold-line text-brand">
                <MessageCircle className="h-4 w-4" strokeWidth={1.25} aria-hidden="true" />
              </span>
              <p className="mt-5 text-[0.9375rem] leading-relaxed text-ink-2 max-w-md">{T.empty}</p>
              <Link to="/profiles" className="btn-secondary btn-compact mt-5">
                {T.catalog}
              </Link>
            </div>
          ) : (
            <ul className="mt-10 divide-y divide-line border-y border-line">
              {q.data.chats.map((c) => (
                <li key={c.id}>
                  <Link
                    to="/chats/$id"
                    params={{ id: c.id }}
                    onClick={() => haptic.tap()}
                    className="flex items-center gap-4 py-4 min-h-16 hover:bg-paper-2/40 transition-colors"
                  >
                    <span className="grid h-11 w-11 shrink-0 place-items-center rounded-full border border-line-strong serif text-lg text-ink">
                      {c.title.replace(/^Гость [0-9A-F]{4} · /, "").slice(0, 1)}
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="flex items-baseline justify-between gap-3">
                        <span className="truncate text-ink">{c.title}</span>
                        <span className="shrink-0 text-[12px] text-ink-muted">
                          {chatTime(c.lastAt, locale)}
                        </span>
                      </span>
                      <span className="mt-1 flex items-center justify-between gap-3">
                        <span className="truncate text-[13px] text-ink-muted">
                          {c.status !== "open" && (
                            <span className="me-1 uppercase tracking-[0.1em] text-[11px]">
                              {c.status === "blocked" ? T.blocked : T.closed} ·
                            </span>
                          )}
                          {c.lastSender === (c.role === "client" ? "client" : "model") &&
                            `${T.you}: `}
                          {c.lastSender === "system"
                            ? systemNoteText(c.lastText, locale) || T.noMessages
                            : c.lastText || T.noMessages}
                        </span>
                        {c.unread > 0 && (
                          <span className="shrink-0 min-w-6 h-6 px-2 grid place-items-center rounded-full bg-ink text-paper text-[12px] tabular-nums">
                            {c.unread}
                          </span>
                        )}
                      </span>
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </>
      )}
      {/* The club offer after the conversations, not in front of them. */}
      <div className="mt-10 max-w-xl">
        <PremiumAccessPromo compact />
      </div>
    </section>
  );
}
