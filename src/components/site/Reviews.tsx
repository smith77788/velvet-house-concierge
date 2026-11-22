import { useQuery } from "@tanstack/react-query";
import { fetchReviews } from "@/lib/reviews.server";
import { useI18n } from "@/lib/i18n";
import type { PublicReview } from "@/server/reviews";
import { reviewAverage, reviewCount, reviewMonth } from "./review-format";

export function Stars({ n }: { n: number }) {
  return (
    <span className="text-brand tracking-[0.15em]" aria-hidden="true">
      {"★".repeat(n)}
      <span className="text-ink/20">{"★".repeat(5 - n)}</span>
    </span>
  );
}

/**
 * Verified guest reviews (approved by a manager), always anonymous: signed
 * «Проверенный гость», month and year only. A profile without reviews of its
 * own shows the latest reviews of the service instead, so a doubting guest
 * still sees that real people used it. Renders nothing until there is at
 * least one review, so a new agency never shows an empty block.
 */
export function Reviews({
  profileId,
  withProfile = false,
}: {
  profileId?: string;
  withProfile?: boolean;
}) {
  const { t, locale } = useI18n();
  const own = useQuery({
    queryKey: ["reviews", profileId ?? "all"],
    queryFn: () => fetchReviews({ data: { profileId } }),
    staleTime: 5 * 60_000,
  });
  const needAgency = !!profileId && own.isSuccess && (own.data?.length ?? 0) === 0;
  const agency = useQuery({
    queryKey: ["reviews", "all"],
    queryFn: () => fetchReviews({ data: {} }),
    staleTime: 5 * 60_000,
    enabled: needAgency,
  });
  const fallback = needAgency;
  const list: PublicReview[] = (fallback ? agency.data : own.data) ?? [];
  if (list.length === 0) return null;
  const showProfile = withProfile || fallback;

  const avg = list.reduce((s, r) => s + r.rating, 0) / list.length;

  return (
    <section className="pt-16 md:pt-24 border-t border-line" aria-labelledby="reviews-title">
      <div className="container-page">
        <div className="flex items-end justify-between gap-4 mb-8 md:mb-12">
          <h2 id="reviews-title" className="display-md text-ink">
            {t(fallback ? "reviews.service" : "reviews.title")}
          </h2>
          {!fallback && (
            <p className="shrink-0 text-[0.9375rem] text-ink-muted tabular-nums">
              <span className="sr-only">{t("reviews.average")}: </span>
              <Stars n={Math.round(avg)} /> {reviewAverage(avg, locale)} ·{" "}
              {reviewCount(list.length, locale)}
            </p>
          )}
        </div>
        <ul className="grid md:grid-cols-2 lg:grid-cols-3 gap-x-8 gap-y-10">
          {list.map((r) => (
            <li key={r.id} className="border-t border-line pt-5">
              <p className="text-[0.9375rem]">
                <Stars n={r.rating} />
                <span className="sr-only">{r.rating} / 5</span>
              </p>
              {r.text && (
                <blockquote className="mt-3 text-[1.0625rem] leading-relaxed text-ink-2 whitespace-pre-line">
                  {r.text}
                </blockquote>
              )}
              <p className="mt-4 meta-xs text-ink-muted">
                {t("reviews.guest")} · {reviewMonth(r.createdAt, locale)}
                {showProfile && r.profileName ? ` · ${r.profileName}` : ""}
              </p>
            </li>
          ))}
        </ul>
        <p className="mt-8 text-[13px] text-ink-muted">{t("reviews.note")}</p>
      </div>
    </section>
  );
}
