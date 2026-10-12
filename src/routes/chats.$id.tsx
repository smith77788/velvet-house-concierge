import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { ArrowUp, Ban, Flag, IdCard } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { appChatAction, appChatSend, appChatThread, type AppThread } from "@/lib/model-chat.server";
import { confirmAction, haptic, useBackButton } from "@/lib/telegram";
import { useI18n } from "@/lib/i18n";
import { BRAND, localeFromSearch } from "@/lib/site";
import { CHAT_TEXT } from "@/lib/chat-text";
import { chatTime, useChatAuth } from "@/lib/use-chat-auth";
import { useBotLink } from "@/components/site/PartnerLinks";

// One anonymous client ⇄ model conversation inside the app. New messages are
// polled every few seconds; what is written here also reaches the other side
// in the Telegram bot, and their answers there appear here.

export const Route = createFileRoute("/chats/$id")({
  head: ({ match }) => ({
    meta: [
      { title: `${CHAT_TEXT[localeFromSearch(match.search)].title} — ${BRAND.name}` },
      { name: "robots", content: "noindex, nofollow" },
    ],
  }),
  component: ChatThreadPage,
});

const MAX = 2000;

function ChatThreadPage() {
  const { id } = Route.useParams();
  const { locale } = useI18n();
  const T = CHAT_TEXT[locale];
  const nav = useNavigate();
  const qc = useQueryClient();
  useBackButton(() => nav({ to: "/chats" }));
  const { initData, ready } = useChatAuth();
  const key = ["app-chat", id];
  const q = useQuery({
    queryKey: key,
    queryFn: () => appChatThread({ data: { initData, chatId: id, after: 0 } }),
    enabled: ready,
    refetchInterval: 4_000,
    refetchIntervalInBackground: false,
  });
  const [text, setText] = useState("");
  const endRef = useRef<HTMLDivElement>(null);
  const count = q.data?.ok ? q.data.messages.length : 0;
  useEffect(() => {
    endRef.current?.scrollIntoView({ block: "end" });
  }, [count]);
  const openBot = useBotLink();

  const send = useMutation({
    mutationFn: (t: string) => appChatSend({ data: { initData, chatId: id, text: t } }),
    onMutate: (t) => {
      // Shown at once; replaced by the stored message on the next poll.
      const prev = qc.getQueryData<AppThread>(key);
      if (prev?.ok)
        qc.setQueryData<AppThread>(key, {
          ...prev,
          messages: [
            ...prev.messages,
            {
              id: Number.MAX_SAFE_INTEGER,
              mine: true,
              sender: prev.chat.role,
              text: t,
              media: null,
              at: new Date().toISOString(),
            },
          ],
        } as AppThread);
      setText("");
      return { prev, t };
    },
    onSuccess: (r, _t, ctx) => {
      if (r.ok) {
        haptic.success();
      } else {
        haptic.error();
        toast.error(r.error);
        if (ctx?.prev) qc.setQueryData(key, ctx.prev);
        setText(ctx?.t ?? "");
      }
      void qc.invalidateQueries({ queryKey: key });
      void qc.invalidateQueries({ queryKey: ["app-chats"] });
    },
    onError: (_e, _t, ctx) => {
      haptic.error();
      toast.error(T.error);
      if (ctx?.prev) qc.setQueryData(key, ctx.prev);
      setText(ctx?.t ?? "");
    },
  });

  const action = useMutation({
    mutationFn: (a: "share" | "block" | "unblock" | "report") =>
      appChatAction({ data: { initData, chatId: id, action: a } }),
    onSuccess: (r) => {
      (r.ok ? toast.success : toast.error)(r.message);
      void qc.invalidateQueries({ queryKey: key });
    },
    onError: () => toast.error(T.error),
  });
  const ask = (question: string, a: "share" | "block" | "report") => {
    haptic.tap();
    void confirmAction(question).then((ok) => ok && action.mutate(a));
  };

  if (!ready || q.isPending)
    return (
      <section className="container-narrow pt-10 pb-20" role="status" aria-busy="true">
        <div className="h-6 w-48 skeleton-luxe" aria-hidden="true" />
      </section>
    );
  if (!q.data?.ok)
    return (
      <section className="container-narrow pt-10 md:pt-20 pb-20">
        <p className="lede">{q.data?.reason === "signin" ? T.signin : T.notFound}</p>
        <Link
          to={q.data?.reason === "signin" ? "/me" : "/chats"}
          className="btn-secondary btn-compact mt-6"
        >
          {q.data?.reason === "signin" ? T.signinCta : T.back}
        </Link>
      </section>
    );

  const { chat, messages } = q.data;
  const model = chat.role === "model";
  const submit = () => {
    const t = text.trim();
    if (!t || send.isPending || chat.blocker) return;
    send.mutate(t);
  };

  return (
    <section className="container-narrow pt-6 md:pt-12 pb-6 flex flex-col min-h-[calc(100dvh-8rem)]">
      <header className="border-b border-line pb-4">
        <Link to="/chats" className="meta text-ink-muted hover:text-ink">
          ← {T.back}
        </Link>
        <h1 className="mt-3 display-sm text-ink">
          {model ? (
            chat.title
          ) : (
            <Link to="/profiles/$id" params={{ id: chat.profileId }} className="hover:underline">
              {chat.title}
            </Link>
          )}
        </h1>
        <p className="mt-2 text-[12px] text-ink-muted">{model ? T.anonModel : T.anon}</p>
        <div className="mt-3 flex flex-wrap gap-2">
          {model && chat.status === "open" && (
            <button
              type="button"
              disabled={action.isPending}
              onClick={() =>
                chat.canShare ? ask(T.shareConfirm, "share") : toast.message(T.noContacts)
              }
              className="chip [--chip-h:2.25rem] inline-flex items-center gap-1.5"
            >
              <IdCard className="w-3.5 h-3.5" strokeWidth={1.5} aria-hidden="true" />
              {T.share}
            </button>
          )}
          {model && chat.status === "open" && (
            <button
              type="button"
              disabled={action.isPending}
              onClick={() => ask(T.blockConfirm, "block")}
              className="chip [--chip-h:2.25rem] inline-flex items-center gap-1.5"
            >
              <Ban className="w-3.5 h-3.5" strokeWidth={1.5} aria-hidden="true" />
              {T.block}
            </button>
          )}
          {model && chat.status === "blocked" && (
            <button
              type="button"
              disabled={action.isPending}
              onClick={() => action.mutate("unblock")}
              className="chip [--chip-h:2.25rem]"
            >
              {T.unblock}
            </button>
          )}
          <button
            type="button"
            disabled={action.isPending}
            onClick={() => ask(T.reportConfirm, "report")}
            className="chip [--chip-h:2.25rem] inline-flex items-center gap-1.5"
          >
            <Flag className="w-3.5 h-3.5" strokeWidth={1.5} aria-hidden="true" />
            {T.report}
          </button>
          <button
            type="button"
            onClick={() => openBot(`m_${chat.profileId}`)}
            className="chip [--chip-h:2.25rem]"
            hidden={model}
          >
            {T.inBot}
          </button>
        </div>
      </header>

      <ol className="flex-1 py-5 space-y-3" aria-live="polite">
        {messages.map((m) =>
          m.sender === "system" ? (
            <li
              key={m.id}
              className="text-center text-[12px] text-ink-muted whitespace-pre-line px-6"
            >
              {m.text}
            </li>
          ) : (
            <li key={m.id} className={`flex ${m.mine ? "justify-end" : "justify-start"}`}>
              <div
                className={`max-w-[82%] px-4 py-2.5 text-[0.9375rem] leading-relaxed whitespace-pre-line break-words ${
                  m.mine ? "bg-ink text-paper" : "bg-paper-2 text-ink border border-line"
                }`}
              >
                {m.text || null}
                {m.media && (
                  <span
                    className={`block text-[12px] italic ${m.mine ? "opacity-70" : "text-ink-muted"}`}
                  >
                    [{m.media}] {T.media}
                  </span>
                )}
                <span
                  className={`block mt-1 text-[10px] ${m.mine ? "opacity-60" : "text-ink-muted"}`}
                >
                  {m.id === Number.MAX_SAFE_INTEGER ? T.sending : chatTime(m.at, locale)}
                </span>
              </div>
            </li>
          ),
        )}
        <div ref={endRef} />
      </ol>

      <div className="sticky bottom-0 bg-paper border-t border-line pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
        {chat.blocker ? (
          <p className="text-[13px] text-ink-muted py-2">{chat.blocker}</p>
        ) : (
          <form
            className="flex items-end gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              submit();
            }}
          >
            <textarea
              value={text}
              onChange={(e) => setText(e.target.value.slice(0, MAX))}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                  e.preventDefault();
                  submit();
                }
              }}
              rows={1}
              placeholder={T.placeholder}
              aria-label={T.placeholder}
              className="flex-1 resize-none max-h-40 min-h-11 border border-line-strong bg-paper px-3 py-2.5 text-[0.9375rem] text-ink focus:outline-none focus:border-ink"
            />
            <button
              type="submit"
              disabled={!text.trim() || send.isPending}
              aria-label={T.send}
              className="h-11 w-11 shrink-0 grid place-items-center rounded-full bg-ink text-paper disabled:opacity-40"
            >
              <ArrowUp className="w-4 h-4" strokeWidth={1.75} aria-hidden="true" />
            </button>
          </form>
        )}
      </div>
    </section>
  );
}
