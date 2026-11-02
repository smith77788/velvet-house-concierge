import { useEffect, useRef, useState } from "react";
import { useRouterState } from "@tanstack/react-router";
import { ArrowUp } from "lucide-react";
import { useI18n } from "@/lib/i18n";
import { haptic } from "@/lib/telegram";

/* -------------------------------------------------------------------------- */
/* Navigation progress                                                         */
/* -------------------------------------------------------------------------- */

/**
 * Hairline gold bar under the top edge while a page is loading. Waits a beat
 * before appearing, so instant (preloaded) navigations never flash it.
 */
export function NavProgress() {
  const pending = useRouterState({ select: (s) => s.status === "pending" || s.isLoading });
  const [phase, setPhase] = useState<"idle" | "loading" | "done">("idle");

  useEffect(() => {
    if (pending) {
      const show = window.setTimeout(() => setPhase("loading"), 120);
      return () => window.clearTimeout(show);
    }
    setPhase((p) => (p === "loading" ? "done" : p));
  }, [pending]);

  useEffect(() => {
    if (phase !== "done") return;
    const hide = window.setTimeout(() => setPhase("idle"), 520);
    return () => window.clearTimeout(hide);
  }, [phase]);

  return <div className="nav-progress" data-phase={phase} aria-hidden="true" />;
}

/* -------------------------------------------------------------------------- */
/* Back to top                                                                 */
/* -------------------------------------------------------------------------- */

const UP_LABEL: Record<string, string> = { ru: "Наверх", en: "Back to top", ar: "إلى الأعلى" };
// Pages with their own bottom composer or a full-screen panel.
const HIDDEN_ON = /^\/(chats\/|admin)/;

/**
 * Round "back to top" button on long pages. Its gold ring fills as the page is
 * read; it floats just above whatever bar is pinned to the bottom (tab bar,
 * sticky request button). Like the browsers' own, it shows when the guest
 * scrolls back up and steps aside while they read on down, so it never sits
 * over the text being read.
 */
export function BackToTop() {
  const { locale } = useI18n();
  const path = useRouterState({ select: (s) => s.location.pathname });
  const ref = useRef<HTMLButtonElement>(null);
  const [visible, setVisible] = useState(false);
  const hidden = HIDDEN_ON.test(path);

  useEffect(() => {
    if (hidden) return;
    let frame = 0;
    let lastY = window.scrollY;
    let wantUp = false;
    const update = () => {
      frame = 0;
      const el = ref.current;
      const vh = window.innerHeight;
      const max = document.documentElement.scrollHeight - vh;
      const y = window.scrollY;
      // Direction with a little hysteresis: a slow scroll counts as well, a
      // finger's jitter does not flip it.
      if (wantUp ? y < lastY : y > lastY) lastY = y;
      else if (Math.abs(y - lastY) > 24) {
        wantUp = y < lastY;
        lastY = y;
      }
      setVisible(wantUp && max > vh * 1.5 && y > vh * 1.2);
      if (!el) return;
      el.style.setProperty("--progress", String(max > 0 ? Math.min(1, y / max) : 0));
      // Sit above the highest bar pinned to the bottom of the screen.
      let top = vh;
      document.querySelectorAll<HTMLElement>("[data-tabbar], [data-bottom-bar]").forEach((bar) => {
        const r = bar.getBoundingClientRect();
        if (r.height > 0 && r.top < top) top = r.top;
      });
      el.style.setProperty("--lift", `${Math.max(0, vh - top)}px`);
    };
    const schedule = () => {
      if (!frame) frame = window.requestAnimationFrame(update);
    };
    update();
    window.addEventListener("scroll", schedule, { passive: true });
    window.addEventListener("resize", schedule);
    return () => {
      window.removeEventListener("scroll", schedule);
      window.removeEventListener("resize", schedule);
      if (frame) window.cancelAnimationFrame(frame);
    };
  }, [hidden, path]);

  if (hidden) return null;
  return (
    <button
      ref={ref}
      type="button"
      className="back-to-top"
      data-visible={visible ? "" : undefined}
      tabIndex={visible ? 0 : -1}
      aria-hidden={visible ? undefined : true}
      aria-label={UP_LABEL[locale] ?? UP_LABEL.en}
      onClick={() => {
        haptic.tap();
        const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
        window.scrollTo({ top: 0, behavior: reduce ? "auto" : "smooth" });
      }}
    >
      <svg className="back-to-top-meter" viewBox="0 0 48 48" aria-hidden="true">
        <circle cx="24" cy="24" r="21" className="back-to-top-track" />
        <circle cx="24" cy="24" r="21" className="back-to-top-ring" />
      </svg>
      <ArrowUp aria-hidden="true" strokeWidth={1.5} />
    </button>
  );
}
