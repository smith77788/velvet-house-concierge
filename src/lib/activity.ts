import { meSyncFavorites, meTrack } from "./me.server";
import { getInitData } from "./telegram";

// Mini App activity for the client base: app opens, viewed and saved
// profiles. Only inside Telegram (signed initData), only actions the guest
// takes in the app, and never blocking: failures are ignored.

export function trackActivity(
  kind: "app_open" | "profile_view",
  profile?: { id: string; name: string },
): void {
  const initData = getInitData();
  if (!initData) return;
  // A profile opened from a manager's personal selection carries ?sel=<id>.
  const sel =
    typeof window !== "undefined" ? new URLSearchParams(window.location.search).get("sel") : null;
  const via = sel && /^[0-9a-f-]{36}$/i.test(sel) ? `sel:${sel}` : undefined;
  void meTrack({
    data: { initData, kind, profileName: profile?.name, profileId: profile?.id, via },
  }).catch(() => {});
}

let favTimer: number | undefined;

/**
 * Mirror the saved profiles to the guest's client card. Inside the Mini App
 * always; on the website (a Telegram sign-in session, no initData) only with
 * `session`, once the card's own list has been merged in, so a partial list
 * from this browser never overwrites it.
 */
export function syncFavorites(ids: string[], session = false): void {
  if (typeof window === "undefined") return;
  const initData = getInitData();
  if (!initData && !session) return;
  window.clearTimeout(favTimer);
  favTimer = window.setTimeout(() => {
    void meSyncFavorites({ data: { initData, ids } }).catch(() => {});
  }, 1500);
}
