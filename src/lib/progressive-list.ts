import { useEffect, useRef, useState } from "react";

/** Cards rendered at first, and added each time the guest nears the end. */
export const PROGRESSIVE_STEP = 24;

/**
 * Render a long list in steps: the first `step` items, then the next ones when
 * the sentinel below the list scrolls into view (or the button is pressed).
 * A full catalogue rendered at once is hundreds of cards and images on a
 * phone inside Telegram. `resetKey` starts over when the filters change.
 */
export function useProgressiveList(total: number, resetKey: string, step = PROGRESSIVE_STEP) {
  const [count, setCount] = useState(step);
  const sentinel = useRef<HTMLDivElement | null>(null);
  useEffect(() => setCount(step), [resetKey, step]);
  const more = () => setCount((c) => Math.min(total, c + step));
  const hasMore = count < total;
  useEffect(() => {
    const el = sentinel.current;
    if (!hasMore || !el || typeof IntersectionObserver === "undefined") return;
    const io = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) setCount((c) => Math.min(total, c + step));
      },
      { rootMargin: "800px 0px" },
    );
    io.observe(el);
    return () => io.disconnect();
  }, [hasMore, total, step, count]);
  return { count: Math.min(count, total), hasMore, more, sentinel };
}
