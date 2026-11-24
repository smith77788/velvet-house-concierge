import { Link } from "@tanstack/react-router";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { useEffect, useState } from "react";
import { catalogNeighbours } from "@/lib/catalog-return";
import { useI18n } from "@/lib/i18n";
import { haptic } from "@/lib/telegram";

const TXT = {
  ru: { label: "Анкеты из каталога", prev: "Предыдущая", next: "Следующая", of: "из" },
  en: { label: "Profiles from the catalogue", prev: "Previous", next: "Next", of: "of" },
  ar: { label: "ملفات من الكتالوج", prev: "السابقة", next: "التالية", of: "من" },
} as const;

/**
 * Previous / next profile in the order the catalogue showed them, so a guest
 * leafs through results without going back to the list each time. The step
 * replaces the history entry: Back still returns straight to the catalogue.
 * Rendered only for a profile opened from the catalogue.
 */
export function ProfileStepper({
  id,
  nameOf,
}: {
  id: string;
  nameOf: (id: string) => string | undefined;
}) {
  const { locale } = useI18n();
  const T = TXT[locale as keyof typeof TXT] ?? TXT.en;
  // Read after mount: the order lives in memory and is absent on the server.
  const [n, setN] = useState<ReturnType<typeof catalogNeighbours>>(null);
  useEffect(() => setN(catalogNeighbours(id)), [id]);
  if (!n) return null;

  const step = (to: string | null, dir: "prev" | "next") => {
    const name = to ? nameOf(to) : undefined;
    const Icon = dir === "prev" ? ChevronLeft : ChevronRight;
    if (!to) return <span className="profile-stepper-slot" aria-hidden="true" />;
    return (
      <Link
        to="/profiles/$id"
        params={{ id: to }}
        replace
        resetScroll
        onClick={() => haptic.select()}
        className={`profile-stepper-link is-${dir}`}
        aria-label={name ? `${T[dir]}: ${name}` : T[dir]}
      >
        {dir === "prev" && <Icon className="rtl:rotate-180" aria-hidden="true" />}
        <span className="min-w-0">
          <small>{T[dir]}</small>
          {name && <span className="serif truncate">{name}</span>}
        </span>
        {dir === "next" && <Icon className="rtl:rotate-180" aria-hidden="true" />}
      </Link>
    );
  };

  return (
    <nav className="container-page profile-stepper" aria-label={T.label}>
      {step(n.prev, "prev")}
      <span className="profile-stepper-count tabular-nums" aria-hidden="true">
        {n.index + 1} {T.of} {n.total}
      </span>
      {step(n.next, "next")}
    </nav>
  );
}
