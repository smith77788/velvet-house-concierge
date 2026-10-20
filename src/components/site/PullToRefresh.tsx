import { useEffect, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useRouter } from "@tanstack/react-router";
import { haptic, useVerticalSwipesLock } from "@/lib/telegram";

// Pull-to-refresh for the main scrolling view. Touch only: on a non-touch
// device nothing attaches. It activates solely at the very top of the page and
// only on a downward drag, so it never steals a normal scroll. While pulling it
// locks Telegram's vertical swipe (which would otherwise minimise the app), and
// on release past the threshold it refetches the page's live data. Everything
// is wrapped so a failure can never break the page.

const THRESHOLD = 72; // px of pull needed to trigger
const MAX = 110; // px the indicator travels at most
const RESIST = 0.5; // drag resistance

export function PullToRefresh() {
  const queryClient = useQueryClient();
  const router = useRouter();
  const [pull, setPull] = useState(0);
  const [refreshing, setRefreshing] = useState(false);
  const active = pull > 2 || refreshing;
  useVerticalSwipesLock(active);

  const state = useRef({ startY: 0, pulling: false, armed: false });

  useEffect(() => {
    if (typeof window === "undefined" || !("ontouchstart" in window)) return;
    const scroller = () => document.scrollingElement || document.documentElement;

    const onStart = (e: TouchEvent) => {
      if (refreshing || e.touches.length !== 1) return;
      state.current.armed = (scroller().scrollTop || 0) <= 0;
      state.current.startY = e.touches[0].clientY;
      state.current.pulling = false;
    };
    const onMove = (e: TouchEvent) => {
      const s = state.current;
      if (!s.armed || refreshing) return;
      const dy = e.touches[0].clientY - s.startY;
      if (dy <= 0) {
        if (s.pulling) {
          s.pulling = false;
          setPull(0);
        }
        return;
      }
      // Only hijack once still at the very top.
      if ((scroller().scrollTop || 0) > 0) {
        s.armed = false;
        if (s.pulling) {
          s.pulling = false;
          setPull(0);
        }
        return;
      }
      s.pulling = true;
      if (e.cancelable) e.preventDefault();
      setPull(Math.min(MAX, dy * RESIST));
    };
    const onEnd = () => {
      const s = state.current;
      if (!s.pulling) return;
      s.pulling = false;
      s.armed = false;
      setPull((p) => {
        if (p >= THRESHOLD) void run();
        return 0;
      });
    };

    const run = async () => {
      setRefreshing(true);
      try {
        haptic.tap();
      } catch {
        /* no haptics */
      }
      const started = Date.now();
      try {
        await Promise.allSettled([queryClient.invalidateQueries(), router.invalidate()]);
      } catch {
        /* keep the UI responsive even if a refetch fails */
      }
      // Keep the spinner up long enough to read as a deliberate refresh.
      const left = 550 - (Date.now() - started);
      if (left > 0) await new Promise((r) => setTimeout(r, left));
      try {
        haptic.success();
      } catch {
        /* no haptics */
      }
      setRefreshing(false);
    };

    window.addEventListener("touchstart", onStart, { passive: true });
    window.addEventListener("touchmove", onMove, { passive: false });
    window.addEventListener("touchend", onEnd, { passive: true });
    window.addEventListener("touchcancel", onEnd, { passive: true });
    return () => {
      window.removeEventListener("touchstart", onStart);
      window.removeEventListener("touchmove", onMove);
      window.removeEventListener("touchend", onEnd);
      window.removeEventListener("touchcancel", onEnd);
    };
  }, [queryClient, router, refreshing]);

  const offset = refreshing ? THRESHOLD : pull;
  const show = offset > 2;
  const ready = pull >= THRESHOLD && !refreshing;

  return (
    <div
      aria-hidden={!show}
      className="ptr-root"
      style={{
        opacity: show ? 1 : 0,
        transform: `translateY(${show ? Math.min(offset, MAX) : 0}px)`,
        transition: state.current.pulling ? "none" : "transform 0.25s ease, opacity 0.25s ease",
      }}
    >
      <span
        className={`ptr-spinner ${refreshing ? "is-spinning" : ""}`}
        style={{
          transform: `rotate(${refreshing ? 0 : Math.min(360, (pull / THRESHOLD) * 300)}deg)`,
          borderTopColor: ready || refreshing ? "var(--brand)" : "var(--line-strong)",
        }}
      />
    </div>
  );
}
