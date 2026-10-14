import { Link } from "@tanstack/react-router";
import { BadgeCheck } from "lucide-react";
import { useI18n } from "@/lib/i18n";
import { haptic } from "@/lib/telegram";
import { VERIFY_TEXT } from "@/lib/verify-text";

/** "We only write from verified contacts · Check a contact" — next to requests and payments. */
export function VerifyShield({ className = "", value }: { className?: string; value?: string }) {
  const { locale } = useI18n();
  const T = VERIFY_TEXT[locale] ?? VERIFY_TEXT.en;
  return (
    <p className={`flex items-start gap-2.5 text-[12.5px] leading-snug text-ink-2 ${className}`}>
      <BadgeCheck
        className="w-3.5 h-3.5 shrink-0 mt-[2px] text-ink-muted"
        strokeWidth={1.4}
        aria-hidden="true"
      />
      <span>
        {T.shield}{" "}
        <Link
          to="/verify"
          search={value ? { q: value } : {}}
          onClick={() => haptic.tap()}
          className="link-line text-ink whitespace-nowrap"
        >
          {T.shieldLink}
        </Link>
      </span>
    </p>
  );
}
