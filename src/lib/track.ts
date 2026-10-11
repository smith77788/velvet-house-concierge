import { trackEvent } from "./analytics.server";
import { isTelegram } from "./telegram";
import type { EventKind } from "@/server/analytics";

// Fire-and-forget product events for the owner's dashboard. Anonymous: a
// random visit id kept for this tab session, nothing else about the guest.

const KEY = "vh_visit";

function visitId(): string {
  try {
    let id = sessionStorage.getItem(KEY);
    if (!id) {
      id = Array.from(crypto.getRandomValues(new Uint8Array(10)), (b) =>
        (b % 36).toString(36),
      ).join("");
      sessionStorage.setItem(KEY, id);
    }
    return id;
  } catch {
    return "anonymousvisit";
  }
}

const once = new Set<string>();

/** Record an event. `onceKey` skips repeats in this page session (e.g. re-renders). */
export function track(
  kind: EventKind,
  opts: { profileId?: string; citySlug?: string; onceKey?: string } = {},
): void {
  if (typeof window === "undefined") return;
  const key = opts.onceKey ?? "";
  if (key) {
    if (once.has(key)) return;
    once.add(key);
  }
  void trackEvent({
    data: {
      kind,
      visit: visitId(),
      profileId: opts.profileId ?? null,
      citySlug: opts.citySlug ?? null,
      source: isTelegram() ? "tg" : "web",
    },
  }).catch(() => {
    /* analytics must never affect the guest */
  });
}
