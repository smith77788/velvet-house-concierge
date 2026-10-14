import { useCallback, useEffect, useRef, useState } from "react";
import { ChevronLeft, ChevronRight, Expand } from "lucide-react";
import { useI18n } from "@/lib/i18n";
import { haptic } from "@/lib/telegram";
import { fadeIn, photoSrc, photoSrcSet } from "@/lib/image";
import { PortraitPlaceholder } from "./ProfileCard";
import { PhotoViewer } from "./PhotoViewer";

const pad = (n: number) => String(n).padStart(2, "0");

function prefersReducedMotion(): boolean {
  if (typeof window === "undefined" || !window.matchMedia) return false;
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

/**
 * Editorial, swipeable profile gallery.
 * Zero-dependency: native CSS scroll-snap gives momentum swipe on touch,
 * arrows + thumbnails + keyboard on desktop. Fixed 4:5 frame → no CLS.
 * RTL-safe (scroll offsets are mirrored for `dir="rtl"`).
 */
export function ProfileGallery({
  images,
  name,
  overlay,
}: {
  images: string[];
  name: string;
  /** Badges rendered on top of the frame (availability, featured…). */
  overlay?: React.ReactNode;
}) {
  const { t, dir } = useI18n();
  const scroller = useRef<HTMLDivElement>(null);
  const [index, setIndex] = useState(0);
  const [viewing, setViewing] = useState<number | null>(null);
  const count = images.length;

  // Track the visible slide from the scroll position (works for swipe + buttons).
  useEffect(() => {
    const el = scroller.current;
    if (!el || count < 2) return;
    let frame = 0;
    const onScroll = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        const w = el.clientWidth || 1;
        const i = Math.round(Math.abs(el.scrollLeft) / w);
        setIndex(Math.max(0, Math.min(count - 1, i)));
      });
    };
    el.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      cancelAnimationFrame(frame);
      el.removeEventListener("scroll", onScroll);
    };
  }, [count]);

  const goTo = useCallback(
    (i: number) => {
      const el = scroller.current;
      if (!el) return;
      const target = Math.max(0, Math.min(count - 1, i));
      const left = target * el.clientWidth * (dir === "rtl" ? -1 : 1);
      el.scrollTo({ left, behavior: prefersReducedMotion() ? "auto" : "smooth" });
      setIndex(target);
    },
    [count, dir],
  );

  const step = (delta: number) => {
    haptic.select();
    goTo(index + delta);
  };

  if (count === 0) {
    return (
      <div className="frame md:[--frame-r:1.1rem] aspect-[4/5]">
        <PortraitPlaceholder name={name} size="lg" caption={t("profile.noPhoto")} />
        {overlay}
      </div>
    );
  }

  const slideLabel = (i: number) => `${t("profile.photo")} ${i + 1} ${t("profile.of")} ${count}`;

  return (
    <div>
      <div className="frame md:[--frame-r:1.1rem] aspect-[4/5] group">
        <div
          ref={scroller}
          className="snap-gallery no-scrollbar absolute inset-0"
          tabIndex={count > 1 ? 0 : undefined}
          role={count > 1 ? "region" : undefined}
          aria-roledescription={count > 1 ? "carousel" : undefined}
          aria-label={count > 1 ? name : undefined}
          onKeyDown={(e) => {
            if (count < 2) return;
            const fwd = dir === "rtl" ? "ArrowLeft" : "ArrowRight";
            const back = dir === "rtl" ? "ArrowRight" : "ArrowLeft";
            if (e.key === fwd) {
              e.preventDefault();
              goTo(index + 1);
            } else if (e.key === back) {
              e.preventDefault();
              goTo(index - 1);
            }
          }}
        >
          {images.map((src, i) => (
            <div
              key={`${src}-${i}`}
              className="relative h-full overflow-hidden"
              role={count > 1 ? "group" : undefined}
              aria-roledescription={count > 1 ? "slide" : undefined}
              aria-label={count > 1 ? slideLabel(i) : undefined}
            >
              <button
                type="button"
                onClick={() => {
                  haptic.tap();
                  setViewing(i);
                }}
                aria-label={`${t("profile.openPhoto")}: ${slideLabel(i)}`}
                className="absolute inset-0 z-[1] cursor-zoom-in"
                tabIndex={-1}
              />
              {/* The small copy (usually cached from the catalogue card or the
                  thumbnails) shows at once; the sharp one fades in over it. */}
              {photoSrcSet(src) && (
                <div
                  className="absolute inset-0 bg-cover bg-[50%_28%] blur-[2px] scale-[1.02]"
                  style={{ backgroundImage: `url("${photoSrc(src, 480)}")` }}
                  aria-hidden="true"
                />
              )}
              <img
                {...fadeIn}
                src={photoSrc(src, 960)}
                srcSet={photoSrcSet(src)}
                sizes="(min-width: 1024px) 50vw, 100vw"
                alt={i === 0 ? name : `${name} — ${slideLabel(i)}`}
                // The photo in view and its neighbours load right away, so a
                // swipe never lands on an empty slide.
                loading={Math.abs(i - index) <= 1 ? "eager" : "lazy"}
                fetchPriority={i === index ? "high" : "auto"}
                decoding="async"
                draggable={false}
                width={800}
                height={1000}
                className="absolute inset-0 w-full h-full object-cover object-[50%_28%] select-none"
              />
            </div>
          ))}
        </div>

        {/* Soft top/bottom shade so overlays stay legible on light photos */}
        <div
          className="pointer-events-none absolute inset-0 bg-gradient-to-b from-ink/15 via-transparent to-ink/20"
          aria-hidden="true"
        />

        {overlay}

        {/* Quiet hint that a tap opens the photo full screen */}
        <span
          className="pointer-events-none absolute bottom-3 start-3 z-[2] grid h-8 w-8 place-items-center rounded-full bg-paper/70 backdrop-blur-sm text-ink"
          aria-hidden="true"
        >
          <Expand className="h-3.5 w-3.5" strokeWidth={1.5} />
        </span>

        {count > 1 && (
          <>
            <div
              className="pointer-events-none absolute bottom-3 end-3 px-2.5 py-1 rounded-full bg-paper/85 backdrop-blur-sm meta-xs text-ink"
              aria-live="polite"
              aria-atomic="true"
            >
              <span className="sr-only">{slideLabel(index)}</span>
              <span aria-hidden="true">
                {pad(index + 1)} / {pad(count)}
              </span>
            </div>

            {/* Arrows: pointer devices only — touch users swipe */}
            <button
              type="button"
              onClick={() => step(-1)}
              disabled={index === 0}
              aria-label={t("profile.prev")}
              className="hidden md:grid absolute start-4 top-1/2 -translate-y-1/2 w-11 h-11 place-items-center rounded-full bg-paper/90 backdrop-blur-sm text-ink opacity-0 group-hover:opacity-100 focus-visible:opacity-100 disabled:opacity-0! transition-opacity duration-500"
            >
              <ChevronLeft
                className="w-5 h-5 rtl:rotate-180"
                strokeWidth={1.25}
                aria-hidden="true"
              />
            </button>
            <button
              type="button"
              onClick={() => step(1)}
              disabled={index === count - 1}
              aria-label={t("profile.next")}
              className="hidden md:grid absolute end-4 top-1/2 -translate-y-1/2 w-11 h-11 place-items-center rounded-full bg-paper/90 backdrop-blur-sm text-ink opacity-0 group-hover:opacity-100 focus-visible:opacity-100 disabled:opacity-0! transition-opacity duration-500"
            >
              <ChevronRight
                className="w-5 h-5 rtl:rotate-180"
                strokeWidth={1.25}
                aria-hidden="true"
              />
            </button>
          </>
        )}
      </div>

      {viewing !== null && (
        <PhotoViewer
          images={images}
          name={name}
          start={viewing}
          onClose={(last) => {
            setViewing(null);
            if (last !== index) goTo(last);
          }}
        />
      )}

      {/* Progress hairlines (mobile) */}
      {count > 1 && (
        <div className="mt-3 flex gap-1.5 px-5 md:px-0 md:hidden" aria-hidden="true">
          {images.map((_, i) => (
            <span
              key={i}
              className={`h-px flex-1 transition-colors duration-500 ${
                i === index ? "bg-brand" : "bg-ink/20"
              }`}
            />
          ))}
        </div>
      )}

      {/* Thumbnails (tablet / desktop) */}
      {count > 1 && (
        <div className="hidden md:flex mt-3 gap-2 overflow-x-auto no-scrollbar">
          {images.map((src, i) => (
            <button
              key={`${src}-thumb-${i}`}
              type="button"
              onClick={() => {
                haptic.select();
                goTo(i);
              }}
              aria-label={slideLabel(i)}
              aria-current={i === index ? "true" : undefined}
              className={`relative shrink-0 w-16 aspect-[4/5] overflow-hidden rounded-md bg-paper-2 transition-opacity duration-500 ${
                i === index
                  ? "opacity-100 ring-1 ring-ink ring-offset-2 ring-offset-paper"
                  : "opacity-55 hover:opacity-100"
              }`}
            >
              <img
                src={photoSrc(src, 480)}
                alt=""
                loading="lazy"
                decoding="async"
                className="absolute inset-0 w-full h-full object-cover object-[50%_28%]"
              />
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
