import { Link, useNavigate } from "@tanstack/react-router";
import { useInfiniteQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { ArrowDown, ArrowUp, WifiOff } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { toast } from "@/lib/toast";
import { getManagerChatThread, readManagerChat } from "@/lib/manager-chat.server";
import { meSendMessage } from "@/lib/me.server";
import { MANAGER_CHAT_TEXT } from "@/lib/manager-chat-text";
import { CHAT_TEXT } from "@/lib/chat-text";
import { chatTime, useChatAuth } from "@/lib/use-chat-auth";
import { haptic } from "@/lib/telegram";
import { useI18n } from "@/lib/i18n";
import { plainText } from "@/lib/plain-text";
import { useAppBack } from "@/lib/use-app-back";

export function ManagerChatThread() {
  const { locale } = useI18n();
  const t = MANAGER_CHAT_TEXT[locale];
  const { initData, ready } = useChatAuth();
  const nav = useNavigate();
  useAppBack(() => nav({ to: "/chats" }));
  const qc = useQueryClient();
  const key = ["manager-chat-thread", initData];
  const q = useInfiniteQuery({
    queryKey: key,
    initialPageParam: null as string | null,
    queryFn: ({ pageParam }) => getManagerChatThread({ data: { initData, before: pageParam } }),
    getNextPageParam: (page) => (page.hasMore ? page.messages[0]?.id : undefined),
    enabled: ready,
    refetchInterval: 5_000,
    refetchIntervalInBackground: false,
    // Do not retain private history after leaving the conversation.
    gcTime: 0,
  });
  const [text, setText] = useState("");
  const retry = useRef<{ text: string; key: string } | null>(null);
  const endRef = useRef<HTMLDivElement>(null);
  const firstScroll = useRef(true);
  const [newBelow, setNewBelow] = useState(false);
  const page = q.data?.pages[0];
  const latest = page?.messages.at(-1);
  const lastId = latest?.id;
  const lastDirection = latest?.direction;

  useEffect(() => {
    if (!lastId) return;
    const bottom =
      window.scrollY + window.innerHeight >= document.documentElement.scrollHeight - 180;
    if (firstScroll.current || lastDirection === "in" || bottom) {
      endRef.current?.scrollIntoView({ block: "end" });
      firstScroll.current = false;
      setNewBelow(false);
    } else setNewBelow(true);
  }, [lastId, lastDirection]);

  const markRead = useMutation({
    mutationFn: (messageIds: string[]) => readManagerChat({ data: { initData, messageIds } }),
    retry: 1,
    onSuccess: (_result, ids) => {
      const seen = new Set(ids);
      qc.setQueryData<typeof q.data>(
        key,
        (old) =>
          old && {
            ...old,
            pages: old.pages.map((p) => ({
              ...p,
              messages: p.messages.map((m) => (seen.has(m.id) ? { ...m, read: true } : m)),
            })),
          },
      );
      void qc.invalidateQueries({ queryKey: ["manager-chat-summary"] });
    },
  });
  const acknowledge = markRead.mutate;
  // Fetching a list, prefetching a route, or polling a background tab is not a read.
  // Send exact rendered IDs so a concurrent incoming message stays unread.
  useEffect(() => {
    if (q.isError || !q.data?.pages[0]?.signedIn || !q.data.pages[0].dbReady) return;
    const unread =
      q.data?.pages
        .flatMap((p) => p.messages)
        .filter((m) => m.direction === "out" && !m.read)
        .map((m) => m.id)
        .slice(0, 500) ?? [];
    if (!unread.length) return;
    const onVisible = () => {
      if (document.visibilityState === "visible") acknowledge(unread);
    };
    onVisible();
    document.addEventListener("visibilitychange", onVisible);
    return () => document.removeEventListener("visibilitychange", onVisible);
  }, [q.data, q.dataUpdatedAt, q.isError, acknowledge]);

  const send = useMutation({
    mutationFn: (message: string) => {
      if (!retry.current || retry.current.text !== message)
        retry.current = { text: message, key: crypto.randomUUID() };
      return meSendMessage({
        data: { initData, text: message, idempotencyKey: retry.current.key },
      });
    },
    onSuccess: (result) => {
      if (!result.ok) {
        toast.error(t.rate);
        return;
      }
      setText("");
      retry.current = null;
      haptic.success();
      void qc.invalidateQueries({ queryKey: ["manager-chat-thread"] });
      void qc.invalidateQueries({ queryKey: ["manager-chat-summary"] });
    },
    onError: () => toast.error(t.sendError),
  });

  const back = (
    <Link to="/chats" className="meta text-ink-muted hover:text-ink">
      ← {t.back}
    </Link>
  );
  if (!ready || q.isPending)
    return (
      <section className="container-narrow pt-6 pb-20" role="status">
        {back}
        <p className="mt-6">{t.loading}</p>
      </section>
    );
  // Only a failed first load replaces the conversation; a failed poll keeps
  // it on screen (with what is being typed) under a "no connection" line.
  if (!page)
    return (
      <section className="container-narrow pt-6 pb-20">
        {back}
        <p role="alert" className="mt-6">
          {t.error}
        </p>
        <button className="btn-secondary mt-4" onClick={() => void q.refetch()}>
          {t.retry}
        </button>
      </section>
    );
  if (!page.signedIn || !page.dbReady)
    return (
      <section className="container-narrow pt-6 pb-20">
        {back}
        <p className="mt-6">{page.signedIn ? t.unavailable : t.signin}</p>
        {!page.signedIn && (
          <Link to="/me" className="btn-secondary mt-4">
            {t.signinCta}
          </Link>
        )}
      </section>
    );

  const messages = [...(q.data?.pages ?? [])].reverse().flatMap((p) => p.messages);
  return (
    <section className="container-narrow pt-6 md:pt-12 pb-6 flex flex-col min-h-[calc(100dvh-8rem)]">
      <header className="border-b border-line pb-4">
        {back}
        <h1 className="mt-3 display-sm text-ink">{t.title}</h1>
        <p className="mt-2 text-[13px] text-ink-muted">{t.intro}</p>
      </header>
      {q.isRefetchError && (
        <p
          role="status"
          className="mt-3 flex items-center gap-2 text-[12px] text-ink-muted border border-line rounded-xl px-3 py-2"
        >
          <WifiOff className="w-3.5 h-3.5 shrink-0" strokeWidth={1.5} aria-hidden="true" />
          {CHAT_TEXT[locale].offline}
        </p>
      )}
      {q.hasNextPage && (
        <button
          type="button"
          className="btn-secondary btn-compact mt-4 self-center"
          disabled={q.isFetching}
          onClick={() => void q.fetchNextPage()}
        >
          {q.isFetchingNextPage ? t.loading : t.older}
        </button>
      )}
      {!messages.length && <p className="py-8 text-ink-muted">{t.empty}</p>}
      <ol className="flex-1 py-5 space-y-3" aria-label={t.title}>
        {messages.map((m) => (
          <li
            key={m.id}
            className={`flex ${m.direction === "in" ? "justify-end" : "justify-start"}`}
          >
            <div
              className={`max-w-[85%] min-w-0 px-4 py-3 text-[0.9375rem] leading-relaxed break-words rounded-[1.25rem] ${m.direction === "in" ? "bg-ink text-paper rounded-ee-md" : "bg-paper-2 text-ink border border-line rounded-es-md"}`}
            >
              <span className="block text-[11px] opacity-70 mb-1">
                {m.direction === "in" ? t.you : t.manager}
              </span>
              <p className="whitespace-pre-wrap">{plainText(m.text)}</p>
              {m.media && <p className="text-[12px] opacity-70 mt-1">{t.media}</p>}
              <time dateTime={m.created_at} className="block mt-2 text-end text-[11px] opacity-70">
                {chatTime(m.created_at, locale)}
              </time>
            </div>
          </li>
        ))}
      </ol>
      <div ref={endRef} />
      <div className="sticky bottom-0 bg-paper border-t border-line pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
        {newBelow && (
          <button
            type="button"
            className="btn-secondary btn-compact mb-3"
            onClick={() => {
              endRef.current?.scrollIntoView({ block: "end", behavior: "smooth" });
              setNewBelow(false);
            }}
          >
            <ArrowDown className="h-4 w-4" aria-hidden="true" />
            {t.newMessages}
          </button>
        )}
        <form
          className="flex items-end gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            if (text.trim() && !send.isPending) send.mutate(text.trim());
          }}
        >
          <textarea
            value={text}
            onChange={(event) => setText(event.target.value)}
            // Enter sends, Shift+Enter breaks the line: as in the model chats.
            onKeyDown={(event) => {
              if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
                event.preventDefault();
                event.currentTarget.form?.requestSubmit();
              }
            }}
            placeholder={t.placeholder}
            aria-label={t.placeholder}
            rows={2}
            maxLength={2000}
            disabled={send.isPending}
            className="field min-w-0 flex-1 resize-none leading-relaxed"
          />
          <button
            type="submit"
            disabled={!text.trim() || send.isPending}
            aria-label={send.isPending ? t.sending : t.send}
            className="h-11 w-11 shrink-0 grid place-items-center rounded-full bg-ink text-paper disabled:opacity-40"
          >
            <ArrowUp className="h-4 w-4" aria-hidden="true" />
          </button>
        </form>
      </div>
    </section>
  );
}
