import { meSyncFavorites, meTrack } from "./me.server";
import { getInitData } from "./telegram";

// Mini App activity for the client base: app opens, viewed and saved
// profiles. Only inside Telegram (signed initData), only actions the guest
// takes in the app, and never blocking: failures are ignored.

export function trackActivity(kind: "app_open" | "profile_view", profileName?: string): void {
  const initData = getInitData();
  if (!initData) return;
  void meTrack({ data: { initData, kind, profileName } }).catch(() => {});
}

let favTimer: number | undefined;

export function syncFavorites(ids: string[]): void {
  if (typeof window === "undefined") return;
  const initData = getInitData();
  if (!initData) return;
  window.clearTimeout(favTimer);
  favTimer = window.setTimeout(() => {
    void meSyncFavorites({ data: { initData, ids } }).catch(() => {});
  }, 1500);
}
