import { mePresence } from "./presence.server";
import { getInitData } from "./telegram";

// Mini App heartbeat for the managers' "in the app now" view
// (src/server/app-presence.ts). Only inside Telegram (signed initData), only
// while the app is on screen, never blocking: failures are ignored. One small
// request every HEARTBEAT_MS plus one per screen change (debounced).

const HEARTBEAT_MS = 30_000;
const DEBOUNCE_MS = 500;

let path = "/";
let profile: { id: string; name: string } | null = null;
let started = false;
let pending: number | undefined;

function send(hidden = false): void {
  const initData = getInitData();
  if (!initData) return;
  const onProfile = profile && path.startsWith("/profiles/") ? profile : null;
  void mePresence({
    data: {
      initData,
      path,
      profileId: onProfile?.id,
      profileName: onProfile?.name,
      hidden: hidden || undefined,
    },
  }).catch(() => {});
}

function soon(): void {
  if (typeof window === "undefined") return;
  window.clearTimeout(pending);
  pending = window.setTimeout(() => send(), DEBOUNCE_MS);
}

function visible(): boolean {
  return typeof document === "undefined" || document.visibilityState === "visible";
}

/** Start once, from the app shell. */
export function startPresence(): void {
  if (started || typeof window === "undefined" || !getInitData()) return;
  started = true;
  window.setInterval(() => {
    if (visible()) send();
  }, HEARTBEAT_MS);
  document.addEventListener("visibilitychange", () => {
    if (visible()) soon();
    else send(true);
  });
  window.addEventListener("pagehide", () => send(true));
  // The first beat waits for app_open to create the guest's card.
  pending = window.setTimeout(() => send(), 2500);
}

/** The guest moved to another screen. */
export function presencePath(next: string): void {
  if (next === path) return;
  path = next;
  if (started) soon();
}

/** The profile on screen (null when leaving it). */
export function presenceProfile(next: { id: string; name: string } | null): void {
  if (next?.id === profile?.id && next?.name === profile?.name) return;
  profile = next;
  if (started && next) soon();
}
