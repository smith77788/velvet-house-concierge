import { useQuery } from "@tanstack/react-query";
import { Clock, Lock, ShieldCheck } from "lucide-react";
import { useI18n } from "@/lib/i18n";
import { publicReplyTime } from "@/lib/analytics.server";
import { replyTimeLabel } from "@/lib/reply-time";
import { VerifyShield } from "./VerifyShield";

// Answers the three doubts a guest has right before sending a request: will
// anyone answer, does this commit me to anything, who sees my details.

export function TrustNotes({
  className = "",
  privacy = true,
}: {
  className?: string;
  /** Off where the page already carries its own privacy promise. */
  privacy?: boolean;
}) {
  const { t, locale } = useI18n();
  const { data: minutes } = useQuery({
    queryKey: ["reply-time"],
    queryFn: () => publicReplyTime(),
    staleTime: 10 * 60_000,
  });
  // Only promise what the data shows: a slow median is better left unsaid.
  const showReply = typeof minutes === "number" && minutes <= 180;
  const items = [
    ...(showReply
      ? [{ icon: Clock, text: `${t("trust.reply")} ${replyTimeLabel(minutes, locale)}` }]
      : []),
    { icon: ShieldCheck, text: t("trust.free") },
    ...(privacy ? [{ icon: Lock, text: t("trust.private") }] : []),
  ];
  return (
    <div className={className}>
      <ul className="space-y-2 text-[12.5px] leading-snug text-ink-2">
        {items.map(({ icon: Icon, text }) => (
          <li key={text} className="flex items-start gap-2.5">
            <Icon
              className="w-3.5 h-3.5 shrink-0 mt-[2px] text-ink-muted"
              strokeWidth={1.4}
              aria-hidden="true"
            />
            {text}
          </li>
        ))}
      </ul>
      <VerifyShield className="mt-2" />
    </div>
  );
}
