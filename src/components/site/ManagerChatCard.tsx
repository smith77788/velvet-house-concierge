import { Link } from "@tanstack/react-router";
import { MessageCircle, Pin } from "lucide-react";
import type { ManagerSummary } from "@/lib/manager-chat.server";
import { MANAGER_CHAT_TEXT } from "@/lib/manager-chat-text";
import { chatTime } from "@/lib/use-chat-auth";
import { haptic } from "@/lib/telegram";
import { plainText } from "@/lib/plain-text";
import type { LocaleCode } from "@/lib/site";

/** A list row only. Opening the thread is the explicit read action. */
export function ManagerChatCard({ data, locale }: { data: ManagerSummary; locale: LocaleCode }) {
  const t = MANAGER_CHAT_TEXT[locale];
  const last = data.lastMessage;
  return (
    <Link
      to="/chats/$id"
      params={{ id: "manager" }}
      onClick={() => haptic.tap()}
      className="mt-8 flex items-center gap-4 rounded-2xl border border-gold-line bg-paper-2/50 p-4 hover:bg-paper-2 transition-colors"
      aria-label={data.unread > 0 ? `${t.title}. ${t.unread}: ${data.unread}` : t.title}
    >
      <span className="grid h-11 w-11 shrink-0 place-items-center rounded-full bg-ink text-paper">
        <MessageCircle className="h-4 w-4" strokeWidth={1.5} aria-hidden="true" />
      </span>
      <span className="min-w-0 flex-1">
        <span className="flex items-center gap-1.5 text-[10px] uppercase tracking-[0.1em] text-brand-2">
          <Pin className="h-3 w-3" aria-hidden="true" />
          {t.pinned}
        </span>
        <span className="mt-1 flex items-baseline justify-between gap-2">
          <span className={`truncate text-ink ${data.unread > 0 ? "font-semibold" : ""}`}>
            {t.title}
          </span>
          {last && (
            <time dateTime={last.created_at} className="shrink-0 text-[11px] text-ink-muted">
              {chatTime(last.created_at, locale)}
            </time>
          )}
        </span>
        <span className="mt-1 flex items-center justify-between gap-3">
          <span className="truncate text-[13px] text-ink-muted">
            {last?.direction === "in" ? `${t.you}: ` : ""}
            {last ? plainText(last.text) || (last.media ? t.media : "—") : t.intro}
          </span>
          {data.unread > 0 && (
            <span
              className="shrink-0 min-w-6 h-6 px-2 grid place-items-center rounded-full bg-ink text-paper text-[12px] tabular-nums"
              aria-hidden="true"
            >
              {data.unread > 99 ? "99+" : data.unread}
            </span>
          )}
        </span>
      </span>
    </Link>
  );
}
