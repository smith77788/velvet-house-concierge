import { useEffect, useRef } from "react";
import { useNavigate, useRouterState } from "@tanstack/react-router";
import { useChatAuth } from "@/lib/use-chat-auth";
import { useManagerChatSummary } from "@/lib/use-chat-unread";
import { MANAGER_CHAT_TEXT } from "@/lib/manager-chat-text";
import { plainText } from "@/lib/plain-text";
import { useI18n } from "@/lib/i18n";
import { haptic } from "@/lib/telegram";
import { toast } from "@/lib/toast";

const SEEN_KEY = "vh:manager-notice";

/**
 * A manager's message shows up on screen, wherever the guest is in the app.
 * Guests who came in from a post and never pressed «Start» get nothing from
 * the bot in Telegram: their messages wait in the app's manager chat, and a
 * badge on «Чаты» is easy to miss. Shown once per undelivered message, never in
 * the chat itself, and the toast does not mark anything as read.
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
  useEffect(() => {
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
    const preview = plainText(last.text ?? "").slice(0, 140);
    haptic.success();
    toast.message(t.noticeTitle, {
      description: preview || undefined,
      duration: 12_000,
      action: {
        label: t.noticeOpen,
        onClick: () => {
          haptic.tap();
          void navigate({ to: "/chats/$id", params: { id: "manager" } });
        },
      },
    });
  }, [last, unread, inChat, locale, navigate]);

  return null;
}
