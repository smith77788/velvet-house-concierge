import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { ChevronLeft, ChevronRight, X } from "lucide-react";
import { useI18n } from "@/lib/i18n";
import { haptic, setMainButtonBlocked, useBackButton, useVerticalSwipesLock } from "@/lib/telegram";
import { fadeIn, photoSrc, photoSrcSet } from "@/lib/image";

const pad = (n: number) => String(n).padStart(2, "0");
// A downward drag past this many pixels closes the viewer.
const CLOSE_DRAG = 110;

/**
 * Full-screen photo viewer over a profile: swipe between photos, swipe down,
 * Esc or Telegram's Back closes it. While open it holds the native back
 * button, hides the MainButton and keeps Telegram from minimising on the
 * downward swipe; `onClose` gets the photo the guest stopped on.
 */
export function PhotoViewer({
  images,
  name,
  start,
  onClose,
}: {
  images: string[];
  name: string;
  start: number;
  onClose: (index: number) => void;
}) {
  const { t, dir } = useI18n();
  const count = images.length;
  const scroller = useRef<HTMLDivElement>(null);
  const stage = useRef<HTMLDivElement>(null);
  const backdrop = useRef<HTMLDivElement>(null);
  const closeBtn = useRef<HTMLButtonElement>(null);
  const [index, setIndex] = useState(start);
  const indexRef = useRef(start);
  indexRef.current = index;

  const close = useCallback(() => onClose(indexRef.current), [onClose]);

  useBackButton(close);
  useVerticalSwipesLock(true);

  // Open on the tapped photo, without an animated scroll from the first one.
  useLayoutEffect(() => {
    const el = scroller.current;
    if (!el) return;
    el.scrollLeft = start * el.clientWidth * (dir === "rtl" ? -1 : 1);
  }, [start, dir]);

  useEffect(() => {
    setMainButtonBlocked(true, "photo-viewer");
    const root = document.documentElement;
    const overflow = root.style.overflow;
    root.style.overflow = "hidden";
    const previous = document.activeElement as HTMLElement | null;
    closeBtn.current?.focus({ preventScroll: true });
    return () => {
      setMainButtonBlocked(false, "photo-viewer");
      root.style.overflow = overflow;
      previous?.focus?.({ preventScroll: true });
    };
  }, []);

  useEffect(() => {
    const el = scroller.current;
    if (!el || count < 2) return;
    let frame = 0;
    const onScroll = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        const i = Math.round(Math.abs(el.scrollLeft) / (el.clientWidth || 1));
        const next = Math.max(0, Math.min(count - 1, i));
        if (next !== indexRef.current) haptic.select();
        setIndex(next);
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
      el.scrollTo({ left: target * el.clientWidth * (dir === "rtl" ? -1 : 1), behavior: "smooth" });
    },
    [count, dir],
  );

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const fwd = dir === "rtl" ? "ArrowLeft" : "ArrowRight";
      const back = dir === "rtl" ? "ArrowRight" : "ArrowLeft";
      if (e.key === "Escape") close();
      else if (e.key === fwd) goTo(indexRef.current + 1);
      else if (e.key === back) goTo(indexRef.current - 1);
      else return;
      e.preventDefault();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [close, goTo, dir]);

  // Swipe down to dismiss: the scroller only pans sideways (touch-action), so
  // vertical movement arrives here and drags the photo with a fading ground.
  const drag = useRef<{ x: number; y: number; axis: "x" | "y" | null; dy: number } | null>(null);
  const paint = (dy: number, animate: boolean) => {
    const s = stage.current;
    const b = backdrop.current;
    const ease = animate ? "transform 260ms var(--ease-editorial)" : "none";
    if (s) {
      s.style.transition = ease;
      s.style.transform = dy
        ? `translate3d(0, ${dy}px, 0) scale(${1 - Math.min(dy, 400) / 2000})`
        : "";
    }
    if (b) {
      b.style.transition = animate ? "opacity 260ms ease-out" : "none";
      b.style.opacity = String(1 - Math.min(dy / 400, 0.7));
    }
  };

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-label={name}
      className="photo-viewer fixed inset-0 z-[80] text-[#eee9e1] select-none"
      onTouchStart={(e) => {
        const p = e.touches[0];
        drag.current =
          e.touches.length === 1 ? { x: p.clientX, y: p.clientY, axis: null, dy: 0 } : null;
      }}
      onTouchMove={(e) => {
        const d = drag.current;
        if (!d) return;
        const p = e.touches[0];
        const dx = p.clientX - d.x;
        const dy = p.clientY - d.y;
        if (!d.axis && Math.hypot(dx, dy) > 8) d.axis = Math.abs(dy) > Math.abs(dx) ? "y" : "x";
        if (d.axis !== "y") return;
        d.dy = Math.max(0, dy);
        paint(d.dy, false);
      }}
      onTouchEnd={() => {
        const d = drag.current;
        drag.current = null;
        if (!d || d.axis !== "y") return;
        if (d.dy > CLOSE_DRAG) {
          haptic.tap();
          close();
        } else paint(0, true);
      }}
    >
      <div ref={backdrop} className="absolute inset-0 bg-black" aria-hidden="true" />

      <div ref={stage} className="absolute inset-0">
        <div
          ref={scroller}
          className="snap-gallery no-scrollbar absolute inset-0 [touch-action:pan-x]"
        >
          {images.map((src, i) => (
            <div key={`${src}-${i}`} className="relative h-full">
              <img
                {...fadeIn}
                src={photoSrc(src, 960)}
                srcSet={photoSrcSet(src, 1440)}
                sizes="100vw"
                alt={`${name} — ${t("profile.photo")} ${i + 1} ${t("profile.of")} ${count}`}
                loading={Math.abs(i - start) <= 1 ? "eager" : "lazy"}
                decoding="async"
                draggable={false}
                className="absolute inset-0 h-full w-full object-contain"
              />
            </div>
          ))}
        </div>
      </div>

      <div className="photo-viewer-bar pointer-events-none absolute inset-x-0 top-0 flex items-center justify-between gap-4 px-4 pb-6">
        <span className="meta-xs tabular-nums opacity-80" aria-live="polite">
          {count > 1 ? `${pad(index + 1)} / ${pad(count)}` : ""}
        </span>
        <button
          ref={closeBtn}
          type="button"
          onClick={() => {
            haptic.tap();
            close();
          }}
          aria-label={t("a11y.close")}
          className="pointer-events-auto grid h-11 w-11 place-items-center rounded-full bg-white/10 backdrop-blur-md hover:bg-white/20 transition-colors"
        >
          <X className="h-5 w-5" strokeWidth={1.5} aria-hidden="true" />
        </button>
      </div>

      {count > 1 && (
        <>
          <button
            type="button"
            onClick={() => goTo(index - 1)}
            disabled={index === 0}
            aria-label={t("profile.prev")}
            className="hidden md:grid absolute start-5 top-1/2 -translate-y-1/2 h-12 w-12 place-items-center rounded-full bg-white/10 backdrop-blur-md hover:bg-white/20 disabled:opacity-0 transition"
          >
            <ChevronLeft className="h-6 w-6 rtl:rotate-180" strokeWidth={1.25} aria-hidden="true" />
          </button>
          <button
            type="button"
            onClick={() => goTo(index + 1)}
            disabled={index === count - 1}
            aria-label={t("profile.next")}
            className="hidden md:grid absolute end-5 top-1/2 -translate-y-1/2 h-12 w-12 place-items-center rounded-full bg-white/10 backdrop-blur-md hover:bg-white/20 disabled:opacity-0 transition"
          >
            <ChevronRight
              className="h-6 w-6 rtl:rotate-180"
              strokeWidth={1.25}
              aria-hidden="true"
            />
          </button>
          <div
            className="photo-viewer-dots pointer-events-none absolute inset-x-0 bottom-0 flex justify-center gap-1.5"
            aria-hidden="true"
          >
            {images.map((_, i) => (
              <span
                key={i}
                className={`h-1.5 rounded-full transition-all duration-300 ${
                  i === index ? "w-5 bg-[#c4a56b]" : "w-1.5 bg-white/35"
                }`}
              />
            ))}
          </div>
        </>
      )}
    </div>,
    document.body,
  );
}
