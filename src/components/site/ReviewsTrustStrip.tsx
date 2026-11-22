import { useQuery } from "@tanstack/react-query";
import { Quote } from "lucide-react";
import { fetchReviewSummary } from "@/lib/reviews.server";
import { useI18n } from "@/lib/i18n";
import { Stars } from "./Reviews";
import { reviewAverage, reviewCount, reviewMonth } from "./review-format";

/**
 * Compact social proof right where a guest hesitates: before sending a
 * request and before paying for access. Real numbers only (approved reviews,
 * their average and the latest words), all anonymous. Renders nothing while
 * there are no approved reviews: no invented figures, no empty block.
 */
export function ReviewsTrustStrip({
  className = "",
  quotes = 1,
}: {
  className?: string;
  /** How many latest quotes to show (0 for the rating line alone). */
  quotes?: number;
}) {
  const { t, locale } = useI18n();
  const { data } = useQuery({
    queryKey: ["reviews", "summary"],
    queryFn: () => fetchReviewSummary(),
    staleTime: 10 * 60_000,
  });
  if (!data || data.count === 0) return null;
  const shown = data.quotes.slice(0, quotes);

  return (
    <aside
      className={`border-y border-line py-4 ${className}`}
      aria-label={t("reviews.strip.title")}
    >
      <p className="flex flex-wrap items-baseline gap-x-2 gap-y-1 text-[13px] text-ink-2 tabular-nums">
        <span className="text-ink">{t("reviews.strip.title")}</span>
        <span className="text-ink-muted" aria-hidden="true">
          ·
        </span>
        <span>
          <span className="sr-only">{t("reviews.average")}: </span>
          <Stars n={Math.round(data.average)} /> {reviewAverage(data.average, locale)}
        </span>
        <span className="text-ink-muted">{reviewCount(data.count, locale)}</span>
      </p>
      {shown.map((r) => (
        <figure key={r.id} className="mt-3 flex gap-2.5">
          <Quote
            className="w-3.5 h-3.5 shrink-0 mt-[3px] text-ink-muted"
            strokeWidth={1.4}
            aria-hidden="true"
          />
          <div className="min-w-0">
            <blockquote className="text-[13.5px] leading-relaxed text-ink-2 line-clamp-3">
              {r.text}
            </blockquote>
            <figcaption className="mt-1 meta-xs text-ink-muted">
              {t("reviews.guest")} · {reviewMonth(r.createdAt, locale)}
            </figcaption>
          </div>
        </figure>
      ))}
      <p className="mt-3 text-[11.5px] leading-snug text-ink-muted">{t("reviews.strip.note")}</p>
    </aside>
  );
}
