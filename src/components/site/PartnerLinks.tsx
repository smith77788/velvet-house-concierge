import { Flag } from "lucide-react";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { fetchBotUsername } from "@/lib/catalog.server";
import { useI18n } from "@/lib/i18n";
import { haptic, isTelegram, tg } from "@/lib/telegram";

// Paid self-placement entry points (src/bot/listings.ts): a report button on
// every profile, which opens the bot with a deep link, and a footer link to the
// /partners page for models and agencies.

const TEXT = {
  ru: { report: "Пожаловаться на анкету", join: "Разместить анкету" },
  en: { report: "Report this profile", join: "Place a profile" },
  ar: { report: "الإبلاغ عن الملف", join: "نشر ملف" },
} as const;

/** Opens the bot with a ?start= payload (inside Telegram without leaving the app). */
export function useBotLink() {
  const { data: bot } = useQuery({
    queryKey: ["bot-username"],
    queryFn: () => fetchBotUsername(),
    staleTime: Infinity,
  });
  return (start: string) => {
    if (!bot) return;
    haptic.tap();
    const url = `https://t.me/${bot}?start=${start}`;
    const w = tg();
    if (isTelegram() && w) w.openTelegramLink(url);
    else window.open(url, "_blank", "noopener");
  };
}

function useText() {
  const { locale } = useI18n();
  return TEXT[locale];
}

export function ReportButton({ id }: { id: string }) {
  const text = useText();
  const open = useBotLink();
  return (
    <button
      type="button"
      onClick={() => open(`r_${id}`)}
      aria-label={text.report}
      title={text.report}
      className="w-11 h-11 grid place-items-center rounded-full border border-line-strong text-ink-muted hover:text-ink hover:bg-paper-2 transition-colors"
    >
      <Flag className="w-[18px] h-[18px]" strokeWidth={1.5} aria-hidden="true" />
    </button>
  );
}

export function JoinLink({ className = "" }: { className?: string }) {
  const text = useText();
  return (
    <Link to="/partners" onClick={() => haptic.tap()} className={className}>
      {text.join}
    </Link>
  );
}
