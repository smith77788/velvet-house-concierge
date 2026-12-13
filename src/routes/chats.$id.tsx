import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import {
  ArrowDown,
  ArrowUp,
  Ban,
  Check,
  CheckCheck,
  Flag,
  IdCard,
  MessageCircle,
  Phone,
  WifiOff,
} from "lucide-react";
import { Fragment, useEffect, useLayoutEffect, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "@/lib/toast";
import { appChatAction, appChatSend, appChatThread, type AppThread } from "@/lib/model-chat.server";
import { confirmAction, haptic, isTelegram, openExternal } from "@/lib/telegram";
import { contactLinks } from "@/lib/contacts";
import { useI18n } from "@/lib/i18n";
import { BRAND, localeFromSearch } from "@/lib/site";
import { CHAT_TEXT, chatProblemText, systemNoteText } from "@/lib/chat-text";
import { useChatAuth } from "@/lib/use-chat-auth";
import { LOCALE_REGISTRY, type LocaleCode } from "@/lib/site";
import { useBotLink } from "@/components/site/use-bot-link";
import { ManagerChatThread } from "@/components/site/ManagerChatThread";
import { useAppBack } from "@/lib/use-app-back";
import { appChatListKey } from "@/lib/use-chat-unread";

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
  component: ConversationPage,
});

function ConversationPage() {
  const { id } = Route.useParams();
  return id === "manager" ? <ManagerChatThread /> : <ChatThreadPage key={id} />;
}

const MAX = 2000;
const OPTIMISTIC_ID = Number.MAX_SAFE_INTEGER;

/** Ready first lines for a client who has not written yet (filled in, not sent). */
const STARTERS: Record<LocaleCode, string[]> = {
  ru: [
    "Здравствуйте! Вы свободны сегодня вечером?",
    "Добрый день! Хочу договориться о встрече на этой неделе. Когда вам удобно?",
    "Здравствуйте! Подскажите, пожалуйста, условия встречи.",
  ],
  en: [
    "Hello! Are you free this evening?",
    "Good afternoon! I would like to arrange a meeting this week. When suits you?",
    "Hello! Could you tell me the terms of a meeting?",
  ],
  ar: [
    "مرحباً! هل أنتِ متاحة هذا المساء؟",
    "مساء الخير! أود ترتيب لقاء هذا الأسبوع. متى يناسبك؟",
    "مرحباً! هل يمكنك إخباري بشروط اللقاء؟",
  ],
};

const draftKey = (id: string) => `vh:chat-draft:${id}`;

function readDraft(id: string): string {
  try {
    return localStorage.getItem(draftKey(id)) ?? "";
  } catch {
    return "";
  }
}

function writeDraft(id: string, text: string) {
  try {
    if (text.trim()) localStorage.setItem(draftKey(id), text);
    else localStorage.removeItem(draftKey(id));
  } catch {
    /* private mode */
  }
}

/** "Today", "Yesterday" or the date, for the separators between days. */
function dayLabel(iso: string, locale: LocaleCode, T: { today: string; yesterday: string }) {
  const d = new Date(iso);
  const today = new Date();
  const yesterday = new Date(today);
  yesterday.setDate(today.getDate() - 1);
  if (d.toDateString() === today.toDateString()) return T.today;
  if (d.toDateString() === yesterday.toDateString()) return T.yesterday;
  return d.toLocaleDateString(LOCALE_REGISTRY[locale].dateLocale, {
    day: "numeric",
    month: "long",
    ...(d.getFullYear() !== today.getFullYear() ? { year: "numeric" } : {}),
  });
}

/** Time of day under a bubble; the day itself is in the separator above. */
const clock = (iso: string, locale: LocaleCode) =>
  new Date(iso).toLocaleTimeString(LOCALE_REGISTRY[locale].dateLocale, {
    hour: "2-digit",
    minute: "2-digit",
  });

const nearBottom = () =>
  window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - 160;

function ChatThreadPage() {
  const { id } = Route.useParams();
  const { locale } = useI18n();
  const T = CHAT_TEXT[locale];
  const nav = useNavigate();
  const qc = useQueryClient();
  useAppBack(() => nav({ to: "/chats" }));
  const { initData, ready } = useChatAuth();
  const key = ["app-chat", initData, id];
  // While a message is on its way, a poll answered before the server stored it
  // would wipe the "sending" bubble and bring it back a moment later.
  const sending = useRef(false);
  const q = useQuery({
    queryKey: key,
    queryFn: () => appChatThread({ data: { initData, chatId: id, after: 0 } }),
    enabled: ready,
    refetchInterval: () => (sending.current ? false : 4_000),
    refetchIntervalInBackground: false,
  });
  const [text, setText] = useState("");
  // An unsent message survives leaving the chat (per conversation, this device).
  const draftLoaded = useRef(false);
  useEffect(() => {
    setText(readDraft(id));
    draftLoaded.current = true;
  }, [id]);
  useEffect(() => {
    if (!draftLoaded.current) return;
    const t = window.setTimeout(() => writeDraft(id, text), 300);
    return () => window.clearTimeout(t);
  }, [id, text]);
  // The field grows with the text, up to a few lines.
  const inputRef = useRef<HTMLTextAreaElement>(null);
  useLayoutEffect(() => {
    const el = inputRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, 160)}px`;
  }, [text]);

  const endRef = useRef<HTMLLIElement>(null);
  const messagesNow = q.data?.ok ? q.data.messages : [];
  const lastId = messagesNow.at(-1)?.id ?? 0;
  const lastMine = !!messagesNow.at(-1)?.mine;
  // Follow new messages only while the reader is at the end; otherwise offer
  // a "new messages" button instead of yanking them away from what they read.
  const [unseenBelow, setUnseenBelow] = useState(false);
  const firstScroll = useRef(true);
  useEffect(() => {
    if (!lastId) return;
    if (firstScroll.current || lastMine || nearBottom()) {
      endRef.current?.scrollIntoView({ block: "end" });
      firstScroll.current = false;
      setUnseenBelow(false);
    } else setUnseenBelow(true);
  }, [lastId, lastMine]);
  useEffect(() => {
    if (!unseenBelow) return;
    const onScroll = () => nearBottom() && setUnseenBelow(false);
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, [unseenBelow]);
  const openBot = useBotLink();

  const send = useMutation({
    mutationFn: (t: string) => appChatSend({ data: { initData, chatId: id, text: t } }),
    onMutate: async (t) => {
      sending.current = true;
      await qc.cancelQueries({ queryKey: key });
      // Shown at once; replaced by the stored message on the next poll.
      const prev = qc.getQueryData<AppThread>(key);
      if (prev?.ok)
        qc.setQueryData<AppThread>(key, {
          ...prev,
          messages: [
            ...prev.messages,
            {
              id: OPTIMISTIC_ID,
              mine: true,
              sender: prev.chat.role,
              text: t,
              media: null,
              at: new Date().toISOString(),
            },
          ],
        } as AppThread);
      setText("");
      writeDraft(id, "");
      return { prev, t };
    },
    onSuccess: (r, _t, ctx) => {
      if (r.ok) {
        haptic.success();
        // Saved, but no one could be notified in Telegram right now.
        if (!r.delivered) toast.message(T.undelivered);
      } else {
        haptic.error();
        toast.error(r.code ? chatProblemText(r.code, locale, r.n) : r.error);
        if (ctx?.prev) qc.setQueryData(key, ctx.prev);
        // Back into the field, unless something new has been typed meanwhile.
        setText((cur) => (cur.trim() ? cur : (ctx?.t ?? "")));
      }
      void qc.invalidateQueries({ queryKey: appChatListKey(initData), exact: true });
    },
    onSettled: () => {
      // Back to polling: this fetch also brings the stored message (or, after
      // a failure, whatever arrived meanwhile) and restarts the interval.
      sending.current = false;
      void qc.invalidateQueries({ queryKey: key });
    },
    onError: (_e, _t, ctx) => {
      haptic.error();
      toast.error(T.error);
      if (ctx?.prev) qc.setQueryData(key, ctx.prev);
      setText((cur) => (cur.trim() ? cur : (ctx?.t ?? "")));
    },
  });

  const action = useMutation({
    mutationFn: (a: "share" | "block" | "unblock" | "report") =>
      appChatAction({ data: { initData, chatId: id, action: a } }),
    onSuccess: (r) => {
      (r.ok ? toast.success : toast.error)(r.code ? chatProblemText(r.code, locale) : r.message);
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
  // A failed first load is a connection problem, not a missing conversation.
  if (q.isError && !q.data)
    return (
      <section className="container-narrow pt-10 md:pt-20 pb-20" role="alert">
        <p className="lede flex items-start gap-3">
          <WifiOff className="w-5 h-5 shrink-0 mt-1" strokeWidth={1.5} aria-hidden="true" />
          {T.loadError}
        </p>
        <div className="mt-6 flex flex-wrap gap-3">
          <button
            type="button"
            onClick={() => {
              haptic.tap();
              void q.refetch();
            }}
            disabled={q.isFetching}
            className="btn-primary btn-compact"
          >
            {T.retry}
          </button>
          <Link to="/chats" className="btn-secondary btn-compact">
            {T.back}
          </Link>
        </div>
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
  const blocker = chat.blockerCode
    ? chatProblemText(chat.blockerCode, locale, chat.blockerN)
    : chat.blocker;
  // "Seen" under my latest message: the other side opened it in the app, or
  // has answered since (in the app or in the bot).
  const myLast = [...messages].reverse().find((m) => m.mine && m.id !== OPTIMISTIC_ID);
  const myLastSeen =
    !!myLast &&
    (chat.peerReadId >= myLast.id ||
      messages.some((m) => !m.mine && m.sender !== "system" && m.id > myLast.id));
  const showStarters = !model && !blocker && !text.trim() && !messages.some((m) => m.mine);
  const submit = () => {
    const t = text.trim();
    if (!t || send.isPending || blocker) return;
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
        {chat.sharedContacts && (
          <SharedContacts contacts={chat.sharedContacts} title={T.sharedContacts} />
        )}
      </header>

      {q.isRefetchError && (
        <p
          role="status"
          className="mt-3 flex items-center gap-2 text-[12px] text-ink-muted border border-line rounded-xl px-3 py-2"
        >
          <WifiOff className="w-3.5 h-3.5 shrink-0" strokeWidth={1.5} aria-hidden="true" />
          {T.offline}
        </p>
      )}

      <ol className="flex-1 py-5 space-y-3" aria-live="polite">
        {messages.map((m, i) => (
          <Fragment key={m.id}>
            {(i === 0 ||
              new Date(messages[i - 1].at).toDateString() !== new Date(m.at).toDateString()) && (
              <li className="pt-2 text-center">
                <span className="meta-xs text-ink-muted">{dayLabel(m.at, locale, T)}</span>
              </li>
            )}
            {m.sender === "system" ? (
              <li
                key={m.id}
                className="text-center text-[12px] text-ink-muted whitespace-pre-line px-6"
              >
                {systemNoteText(m.text, locale)}
              </li>
            ) : (
              <li key={m.id} className={`flex ${m.mine ? "justify-end" : "justify-start"}`}>
                <div
                  className={`max-w-[82%] px-4 py-2.5 text-[0.9375rem] leading-relaxed whitespace-pre-line break-words rounded-[1.25rem] ${
                    m.mine
                      ? "bg-ink text-paper rounded-ee-md"
                      : "bg-paper-2 text-ink border border-line rounded-es-md"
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
                    className={`mt-1 flex items-center justify-end gap-1 text-[10px] ${m.mine ? "opacity-70" : "text-ink-muted"}`}
                  >
                    {m.id === OPTIMISTIC_ID ? T.sending : clock(m.at, locale)}
                    {m.id === myLast?.id &&
                      (myLastSeen ? (
                        <>
                          <CheckCheck className="w-3 h-3" strokeWidth={2} aria-hidden="true" />
                          <span>{T.seen}</span>
                        </>
                      ) : (
                        <>
                          <Check className="w-3 h-3" strokeWidth={2} aria-hidden="true" />
                          <span className="sr-only">{T.delivered}</span>
                        </>
                      ))}
                  </span>
                </div>
              </li>
            )}
          </Fragment>
        ))}
        <li ref={endRef} aria-hidden="true" />
      </ol>

      <div className="sticky bottom-0 bg-paper border-t border-line pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
        {unseenBelow && (
          <button
            type="button"
            onClick={() => {
              haptic.tap();
              endRef.current?.scrollIntoView({ block: "end", behavior: "smooth" });
              setUnseenBelow(false);
            }}
            className="absolute -top-12 start-1/2 -translate-x-1/2 rtl:translate-x-1/2 chip [--chip-h:2.25rem] bg-paper! shadow-sm inline-flex items-center gap-1.5"
          >
            <ArrowDown className="w-3.5 h-3.5" strokeWidth={1.5} aria-hidden="true" />
            {T.newMessages}
          </button>
        )}
        {showStarters && (
          <div className="pb-3">
            <p className="text-[12px] text-ink-muted mb-2">{T.starters}</p>
            <div className="flex flex-wrap gap-2">
              {STARTERS[locale].map((line) => (
                <button
                  key={line}
                  type="button"
                  onClick={() => {
                    haptic.select();
                    setText(line);
                    inputRef.current?.focus();
                  }}
                  className="chip [--chip-h:2.5rem] rounded-2xl! justify-start py-2 text-start whitespace-normal text-[13px]"
                >
                  {line}
                </button>
              ))}
            </div>
          </div>
        )}
        {blocker ? (
          <p className="text-[13px] text-ink-muted py-2">{blocker}</p>
        ) : (
          <form
            className="flex items-end gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              submit();
            }}
          >
            <textarea
              ref={inputRef}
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
              className="flex-1 resize-none max-h-40 min-h-11 rounded-[1.375rem] border border-line-strong bg-paper px-3 py-2.5 text-[0.9375rem] text-ink focus:outline-none focus:border-ink"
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

/** The model's contacts, once she shared them here: one tap opens each. */
function SharedContacts({
  contacts,
  title,
}: {
  contacts: Parameters<typeof contactLinks>[0];
  title: string;
}) {
  const links = contactLinks(contacts);
  if (!links.length) return null;
  return (
    <div className="mt-4 border border-gold-line rounded-2xl bg-paper-2/40 px-4 py-3">
      <p className="meta-xs text-ink-muted flex items-center gap-1.5">
        <IdCard className="w-3.5 h-3.5" strokeWidth={1.5} aria-hidden="true" />
        {title}
      </p>
      <ul className="mt-2 flex flex-wrap gap-2">
        {links.map((c) => (
          <li key={c.kind}>
            {c.href ? (
              <a
                href={c.href}
                target={c.href.startsWith("https://") ? "_blank" : undefined}
                rel="noopener noreferrer"
                onClick={(e) => {
                  haptic.tap();
                  // Inside Telegram an external link must leave the Mini App.
                  if (isTelegram() && c.href!.startsWith("https://")) {
                    e.preventDefault();
                    openExternal(c.href!);
                  }
                }}
                className="chip [--chip-h:2.25rem] inline-flex items-center gap-1.5"
              >
                {c.kind === "phone" ? (
                  <Phone className="w-3.5 h-3.5" strokeWidth={1.5} aria-hidden="true" />
                ) : (
                  <MessageCircle className="w-3.5 h-3.5" strokeWidth={1.5} aria-hidden="true" />
                )}
                {c.kind === "whatsapp" ? `WhatsApp ${c.label}` : c.label}
              </a>
            ) : (
              <span className="text-[13px] text-ink-2">{c.label}</span>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}
