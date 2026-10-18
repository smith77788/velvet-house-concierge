import { Flag } from "lucide-react";
import { Link } from "@tanstack/react-router";
import { useI18n } from "@/lib/i18n";
import { haptic } from "@/lib/telegram";
import { useBotLink } from "./use-bot-link";

// Paid self-placement entry points (src/bot/listings.ts): a report button on
// every profile, which opens the bot with a deep link, and a footer link to the
// /partners page for models and agencies.

const TEXT = {
  ru: { report: "Пожаловаться на анкету", join: "Разместить анкету" },
  en: { report: "Report this profile", join: "Place a profile" },
  ar: { report: "الإبلاغ عن الملف", join: "نشر ملف" },
} as const;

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
