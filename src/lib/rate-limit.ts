// Per-process fixed-window limiter shared by the public endpoints (requests,
// anonymous analytics events). Bounded: a bot rotating source addresses can keep
// every entry alive, so once `maxKeys` is reached expired entries are swept and,
// if that is not enough, the oldest key is evicted.

export type FixedWindowLimiter = (key: string, now?: number) => boolean;

export function fixedWindowLimiter(opts: {
  windowMs: number;
  max: number;
  maxKeys: number;
}): FixedWindowLimiter {
  const hits = new Map<string, { count: number; resetAt: number }>();
  return (key, now = Date.now()) => {
    if (!hits.has(key) && hits.size >= opts.maxKeys) {
      for (const [k, v] of hits) if (v.resetAt <= now) hits.delete(k);
      if (hits.size >= opts.maxKeys) {
        const oldest = hits.keys().next().value;
        if (oldest !== undefined) hits.delete(oldest);
      }
    }
    const h = hits.get(key);
    if (!h || h.resetAt <= now) {
      hits.set(key, { count: 1, resetAt: now + opts.windowMs });
      return true;
    }
    return ++h.count <= opts.max;
  };
}
