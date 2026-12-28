import { useEffect, useRef } from "react";
import { useNavigate, useRouterState } from "@tanstack/react-router";
import { useChatAuth } from "@/lib/use-chat-auth";
import { useManagerChatSummary } from "@/lib/use-chat-unread";
import { MANAGER_CHAT_TEXT } from "@/lib/manager-chat-text";
import { useI18n } from "@/lib/i18n";
import { haptic } from "@/lib/telegram";
import { toast } from "@/lib/toast";

const SEEN_KEY = "vh:manager-notice";

/**
 * A manager's message shows up on screen, wherever the guest is in the app.
 * Guests who came in from a post and never pressed «Start» get nothing from
 * the bot in Telegram: their messages wait in the app's manager chat, and a
 * badge on «Чаты» is easy to miss. Shown once per undelivered message, never in
 * the chat itself. The global notice is generic: it never copies private message
 * text, and nothing is marked read.
 */
export function ManagerMessageNotice() {
  const { locale } = useI18n();
  const auth = useChatAuth();
  const summary = useManagerChatSummary(auth);
  const navigate = useNavigate();
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  const inChat = pathname.startsWith("/chats/manager");
  const shown = useRef<string | null>(null);

  const last = summary.data?.lastMessage;
  const unread = summary.data?.signedIn ? summary.data.unread : 0;
  const fresh =
    auth.ready &&
    summary.isSuccess &&
    summary.isFetchedAfterMount &&
    summary.fetchStatus === "idle" &&
    summary.data?.signedIn === true &&
    summary.data.dbReady === true;
  useEffect(() => {
    // Cached or failed reads are not evidence of a current message for this launch.
    if (!fresh) return;
    // Only what Telegram could not deliver: the rest already arrived in the bot.
    if (!last || last.direction !== "out" || last.delivered !== false) return;
    if (unread < 1 || inChat) return;
    if (shown.current === last.id) return;
    try {
      if (sessionStorage.getItem(SEEN_KEY) === last.id) return;
      sessionStorage.setItem(SEEN_KEY, last.id);
    } catch {
      /* storage blocked: the ref still keeps it to once per screen */
    }
    shown.current = last.id;
    const t = MANAGER_CHAT_TEXT[locale];
    haptic.success();
    toast.message(t.noticeTitle, {
      duration: 12_000,
      action: {
        label: t.noticeOpen,
        onClick: () => {
          haptic.tap();
          void navigate({ to: "/chats/$id", params: { id: "manager" } });
        },
      },
    });
  }, [fresh, last, unread, inChat, locale, navigate]);

  return null;
}
