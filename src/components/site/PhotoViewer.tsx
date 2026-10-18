import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { ChevronLeft, ChevronRight, X } from "lucide-react";
import { useI18n } from "@/lib/i18n";
import { haptic, setMainButtonBlocked, useBackButton, useVerticalSwipesLock } from "@/lib/telegram";
import { fadeIn, photoSrc, photoSrcSet } from "@/lib/image";

const pad = (n: number) => String(n).padStart(2, "0");
// A downward drag past this many pixels closes the viewer.
const CLOSE_DRAG = 110;
// Double tap zooms to this scale; a pinch may go up to MAX_ZOOM.
const TAP_ZOOM = 2.5;
const MAX_ZOOM = 4;
// Two taps this close in time and space are a double tap.
const DOUBLE_TAP_MS = 280;
const DOUBLE_TAP_PX = 32;

type Zoom = { s: number; x: number; y: number };
const NO_ZOOM: Zoom = { s: 1, x: 0, y: 0 };

/** How far a photo scaled by `s` may pan before its edge leaves the screen. */
function panLimit(img: HTMLImageElement, s: number) {
  // Layout size: unaffected by the zoom transform already on the photo.
  const w = img.offsetWidth;
  const h = img.offsetHeight;
  const ratio =
    img.naturalWidth && img.naturalHeight ? img.naturalWidth / img.naturalHeight : w / h;
  // object-contain: the picture itself is smaller than its box on one axis.
  const cw = Math.min(w, h * ratio);
  const ch = Math.min(h, w / ratio);
  return { x: Math.max(0, (cw * s - w) / 2), y: Math.max(0, (ch * s - h) / 2) };
}

/** Centre of the slide holding a photo (the zoom origin), on screen. */
function slideCentre(img: HTMLImageElement) {
  const box = (img.parentElement ?? img).getBoundingClientRect();
  return { x: box.left + box.width / 2, y: box.top + box.height / 2 };
}

function clampZoom(img: HTMLImageElement, z: Zoom): Zoom {
  const s = Math.max(1, Math.min(MAX_ZOOM, z.s));
  const lim = panLimit(img, s);
  return {
    s,
    x: Math.max(-lim.x, Math.min(lim.x, z.x)),
    y: Math.max(-lim.y, Math.min(lim.y, z.y)),
  };
}

/**
 * Full-screen photo viewer over a profile: swipe between photos, pinch or
 * double-tap to zoom in (and drag the zoomed photo), swipe down, Esc or
 * Telegram's Back closes it. While open it holds the native back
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
  const photos = useRef<(HTMLImageElement | null)[]>([]);
  const zoom = useRef<Zoom>(NO_ZOOM);
  const [zoomed, setZoomed] = useState(false);

  const close = useCallback(() => onClose(indexRef.current), [onClose]);

  // Apply a zoom to the photo on screen. While zoomed the strip stops paging,
  // so a one-finger drag moves around the photo instead of to the next one.
  const applyZoom = useCallback((next: Zoom, animate: boolean) => {
    const img = photos.current[indexRef.current];
    if (!img) return;
    const z = next.s > 1 ? clampZoom(img, next) : NO_ZOOM;
    zoom.current = z;
    img.style.transition = animate ? "transform 260ms var(--ease-editorial)" : "none";
    img.style.transform = z.s > 1 ? `translate3d(${z.x}px, ${z.y}px, 0) scale(${z.s})` : "";
    setZoomed(z.s > 1);
  }, []);

  // A photo left zoomed resets once the guest has paged away from it.
  useEffect(() => {
    for (const [i, img] of photos.current.entries()) {
      if (img && i !== index) img.style.transform = "";
    }
    zoom.current = NO_ZOOM;
    setZoomed(false);
  }, [index]);

  const zoomAt = useCallback(
    (clientX: number, clientY: number) => {
      const img = photos.current[indexRef.current];
      if (!img) return;
      haptic.tap();
      if (zoom.current.s > 1) return applyZoom(NO_ZOOM, true);
      // Keep the tapped point under the finger: origin is the photo's centre.
      const c = slideCentre(img);
      const dx = clientX - c.x;
      const dy = clientY - c.y;
      applyZoom({ s: TAP_ZOOM, x: dx * (1 - TAP_ZOOM), y: dy * (1 - TAP_ZOOM) }, true);
    },
    [applyZoom],
  );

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
      if (e.key === "Escape") {
        if (zoom.current.s > 1) applyZoom(NO_ZOOM, true);
        else close();
      } else if (e.key === fwd) goTo(indexRef.current + 1);
      else if (e.key === back) goTo(indexRef.current - 1);
      else return;
      e.preventDefault();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [close, goTo, dir, applyZoom]);

  // Swipe down to dismiss: the scroller only pans sideways (touch-action), so
  // vertical movement arrives here and drags the photo with a fading ground.
  // Two fingers pinch-zoom the photo; one finger pans it while zoomed.
  const drag = useRef<{ x: number; y: number; axis: "x" | "y" | null; dy: number } | null>(null);
  const pinch = useRef<{ dist: number; mx: number; my: number; from: Zoom } | null>(null);
  const pan = useRef<{ x: number; y: number; from: Zoom; moved: boolean } | null>(null);
  const lastTap = useRef<{ t: number; x: number; y: number } | null>(null);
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
  const centre = () => {
    const img = photos.current[indexRef.current];
    return img ? slideCentre(img) : { x: 0, y: 0 };
  };

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-label={name}
      className="photo-viewer fixed inset-0 z-[80] text-[#eee9e1] select-none"
      onTouchStart={(e) => {
        if (e.touches.length === 2) {
          const [a, b] = [e.touches[0], e.touches[1]];
          drag.current = null;
          pan.current = null;
          lastTap.current = null;
          const c = centre();
          pinch.current = {
            dist: Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY) || 1,
            mx: (a.clientX + b.clientX) / 2 - c.x,
            my: (a.clientY + b.clientY) / 2 - c.y,
            from: zoom.current,
          };
          return;
        }
        if (e.touches.length !== 1) return;
        const p = e.touches[0];
        if (zoom.current.s > 1) {
          drag.current = null;
          pan.current = { x: p.clientX, y: p.clientY, from: zoom.current, moved: false };
          return;
        }
        drag.current = { x: p.clientX, y: p.clientY, axis: null, dy: 0 };
      }}
      onTouchMove={(e) => {
        const pz = pinch.current;
        if (pz && e.touches.length === 2) {
          const [a, b] = [e.touches[0], e.touches[1]];
          const dist = Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY);
          const s = Math.max(1, Math.min(MAX_ZOOM, (pz.from.s * dist) / pz.dist));
          const k = s / pz.from.s;
          // The point between the fingers stays put while the scale changes.
          applyZoom(
            { s, x: pz.mx - (pz.mx - pz.from.x) * k, y: pz.my - (pz.my - pz.from.y) * k },
            false,
          );
          return;
        }
        const pn = pan.current;
        if (pn && e.touches.length === 1) {
          const p = e.touches[0];
          const dx = p.clientX - pn.x;
          const dy = p.clientY - pn.y;
          if (Math.hypot(dx, dy) > 6) pn.moved = true;
          applyZoom({ s: pn.from.s, x: pn.from.x + dx, y: pn.from.y + dy }, false);
          return;
        }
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
      onTouchEnd={(e) => {
        if (pinch.current) {
          if (e.touches.length > 0) return;
          pinch.current = null;
          // A pinch that ends near 1× snaps back to the whole photo.
          if (zoom.current.s < 1.1) applyZoom(NO_ZOOM, true);
          return;
        }
        const pn = pan.current;
        pan.current = null;
        const d = drag.current;
        drag.current = null;
        if (d?.axis === "y") {
          if (d.dy > CLOSE_DRAG) {
            haptic.tap();
            close();
          } else paint(0, true);
          return;
        }
        // A still tap (no drag, no pan): two of them in a row toggle the zoom.
        if ((d && d.axis) || pn?.moved) return;
        const p = e.changedTouches[0];
        if (!p || (e.target as HTMLElement).closest("button")) return;
        const now = Date.now();
        const last = lastTap.current;
        if (
          last &&
          now - last.t < DOUBLE_TAP_MS &&
          Math.hypot(p.clientX - last.x, p.clientY - last.y) < DOUBLE_TAP_PX
        ) {
          lastTap.current = null;
          e.preventDefault();
          zoomAt(p.clientX, p.clientY);
        } else lastTap.current = { t: now, x: p.clientX, y: p.clientY };
      }}
      onDoubleClick={(e) => {
        if ((e.target as HTMLElement).closest("button")) return;
        zoomAt(e.clientX, e.clientY);
      }}
    >
      <div ref={backdrop} className="absolute inset-0 bg-black" aria-hidden="true" />

      <div ref={stage} className="absolute inset-0">
        <div
          ref={scroller}
          className="snap-gallery no-scrollbar absolute inset-0 [touch-action:pan-x]"
          // Zoomed: the strip holds still and the fingers move the photo.
          style={zoomed ? { overflowX: "hidden", touchAction: "none" } : undefined}
        >
          {images.map((src, i) => (
            <div key={`${src}-${i}`} className="relative h-full">
              <img
                {...fadeIn}
                ref={(el) => {
                  fadeIn.ref(el);
                  photos.current[i] = el;
                }}
                src={photoSrc(src, 960)}
                srcSet={photoSrcSet(src, 1440)}
                sizes="100vw"
                alt={`${name} — ${t("profile.photo")} ${i + 1} ${t("profile.of")} ${count}`}
                loading={Math.abs(i - start) <= 1 ? "eager" : "lazy"}
                decoding="async"
                draggable={false}
                className={`absolute inset-0 h-full w-full object-contain will-change-transform ${
                  zoomed && i === index ? "cursor-zoom-out" : "cursor-zoom-in"
                }`}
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
