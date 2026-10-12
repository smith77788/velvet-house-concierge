import { useQuery } from "@tanstack/react-query";
import { publicReplyTime } from "./analytics.server";
import { useI18n } from "./i18n";
import { replyTimeLabel } from "./reply-time";

const NEUTRAL: Record<string, string> = {
  ru: "Ответим лично в Telegram",
  en: "A personal reply in Telegram",
  ar: "رد شخصي في تيليجرام",
};

/**
 * The reply promise next to a request button. Only what the data shows: the
 * managers' real median reply time when it is quick, otherwise no number at
 * all — a broken "5 minutes" costs more trust than it wins.
 */
export function useReplyPromise(): string {
  const { t, locale } = useI18n();
  const { data: minutes } = useQuery({
    queryKey: ["reply-time"],
    queryFn: () => publicReplyTime(),
    staleTime: 10 * 60_000,
  });
  if (typeof minutes === "number" && minutes <= 60)
    return `${t("trust.reply")} ${replyTimeLabel(Math.max(1, minutes), locale)}`;
  return NEUTRAL[locale] ?? NEUTRAL.en;
}
