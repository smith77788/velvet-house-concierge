import { Link, useNavigate } from "@tanstack/react-router";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { catalogNeighbours } from "@/lib/catalog-return";
import { useI18n } from "@/lib/i18n";
import { haptic } from "@/lib/telegram";
import { photoSrc } from "@/lib/image";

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
  photoOf,
}: {
  id: string;
  nameOf: (id: string) => string | undefined;
  /** Hero photo of a profile, warmed up so the next step opens instantly. */
  photoOf?: (id: string) => string | null | undefined;
}) {
  const { locale } = useI18n();
  const T = TXT[locale as keyof typeof TXT] ?? TXT.en;
  // Read after mount: the order lives in memory and is absent on the server.
  const [n, setN] = useState<ReturnType<typeof catalogNeighbours>>(null);
  useEffect(() => setN(catalogNeighbours(id)), [id]);
  const navigate = useNavigate();
  const prev = n?.prev ?? null;
  const next = n?.next ?? null;

  // The neighbours' photos load in the background: the step feels instant.
  const photoRef = useRef(photoOf);
  photoRef.current = photoOf;
  useEffect(() => {
    for (const pid of [next, prev]) {
      const url = pid ? photoRef.current?.(pid) : null;
      if (url) new Image().src = photoSrc(url, 960);
    }
  }, [prev, next]);

  // A horizontal swipe over the profile text (not the photos, a sheet or a
  // field) or ←/→ on a keyboard steps to the neighbour, like leafing a book.
  useEffect(() => {
    if (!prev && !next) return;
    const rtl = document.documentElement.dir === "rtl";
    const go = (dir: "prev" | "next") => {
      const to = dir === "prev" ? prev : next;
      if (!to) return;
      haptic.select();
      void navigate({ to: "/profiles/$id", params: { id: to }, replace: true, resetScroll: true });
    };
    const ignore = (t: EventTarget | null) =>
      t instanceof Element &&
      !!t.closest(
        "input, textarea, select, [contenteditable], [role=dialog], .profile-detail-gallery, .catalog-quick-row, [data-no-swipe], [class*=overflow-x], [class*=snap-x]",
      );
    let start: { x: number; y: number; t: number } | null = null;
    const down = (e: TouchEvent) => {
      if (e.touches.length !== 1 || ignore(e.target)) return void (start = null);
      start = { x: e.touches[0].clientX, y: e.touches[0].clientY, t: Date.now() };
    };
    const up = (e: TouchEvent) => {
      if (!start) return;
      const dx = e.changedTouches[0].clientX - start.x;
      const dy = e.changedTouches[0].clientY - start.y;
      const quick = Date.now() - start.t < 600;
      start = null;
      if (!quick || Math.abs(dx) < 70 || Math.abs(dx) < Math.abs(dy) * 2) return;
      // Swiping left reveals the next profile (mirrored right-to-left).
      const forward = rtl ? dx > 0 : dx < 0;
      go(forward ? "next" : "prev");
    };
    const key = (e: KeyboardEvent) => {
      if (e.altKey || e.ctrlKey || e.metaKey || e.shiftKey || ignore(e.target)) return;
      if (e.key === "ArrowLeft") go(rtl ? "next" : "prev");
      else if (e.key === "ArrowRight") go(rtl ? "prev" : "next");
    };
    document.addEventListener("touchstart", down, { passive: true });
    document.addEventListener("touchend", up, { passive: true });
    document.addEventListener("keydown", key);
    return () => {
      document.removeEventListener("touchstart", down);
      document.removeEventListener("touchend", up);
      document.removeEventListener("keydown", key);
    };
  }, [prev, next, navigate]);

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
