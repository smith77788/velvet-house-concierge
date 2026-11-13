import { useMemo } from "react";
import type { ProfileRow } from "@/lib/profiles";
import { recommendFor } from "@/lib/recommend";
import { useI18n } from "@/lib/i18n";
import { ProfileCard } from "./ProfileCard";

/**
 * "Picked for you" — a personal discovery band built from the profiles the
 * guest recently opened (device-only taste seeds). Unlike the catalogue's
 * ranked order, this row is the `recommendFor` engine in full: candidates are
 * scored by affinity to the seeds, the seeds themselves are left out so every
 * card is something new, and Maximal Marginal Relevance keeps the row varied
 * rather than four near-identical profiles. It is the upper bound of
 * content-based discovery on the attributes we hold — no model, no network,
 * nothing about the guest ever leaves the device.
 *
 * Renders nothing unless there is a real taste signal and at least two varied
 * picks: a single-card "recommendation" is noise, and the whole point of the
 * band is the diversity MMR brings to a handful of results.
 */
export function ForYouStrip({
  all,
  viewedIds,
  limit = 8,
}: {
  all: ProfileRow[];
  viewedIds: string[];
  limit?: number;
}) {
  const { t } = useI18n();
  const picks = useMemo(() => recommendFor(all, viewedIds, limit), [all, viewedIds, limit]);
  if (picks.length < 2) return null;

  return (
    <section className="container-page pt-6 md:pt-10" aria-label={t("catalog.forYou.aria")}>
      <div className="flex items-baseline justify-between gap-4 mb-4 md:mb-6">
        <h2 className="serif text-[1.375rem] md:text-[1.75rem] leading-tight text-ink">
          {t("catalog.forYou.title")}
        </h2>
      </div>
      <p className="mb-5 md:mb-6 max-w-2xl text-[12.5px] md:text-[13px] leading-relaxed text-ink-muted">
        {t("catalog.forYou.lede")}
      </p>
      {/* Native scroll-snap row: momentum swipe on touch, no JS carousel. */}
      <ul
        className="no-scrollbar flex gap-4 md:gap-6 overflow-x-auto pb-1 snap-x"
        style={{ scrollSnapType: "x proximity" }}
      >
        {picks.map((profile, i) => (
          <li
            key={profile.id}
            className="snap-start shrink-0 w-[46%] min-[420px]:w-[9.5rem] sm:w-[11rem] md:w-[13rem]"
            style={{ scrollSnapAlign: "start" }}
          >
            <ProfileCard
              profile={profile}
              index={i}
              layout="grid"
              headingLevel="h3"
              sizes="(min-width: 768px) 13rem, 46vw"
            />
          </li>
        ))}
      </ul>
    </section>
  );
}
