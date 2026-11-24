// After a deploy, a tab opened on the previous build still points at the old
// hashed chunks (e.g. /assets/profiles._id-CUo14QjL.js), which no longer
// exist. The next lazy route or component then fails with "Failed to fetch
// dynamically imported module". A reload picks up the new build, so we do one
// automatically. The timestamp in sessionStorage keeps it to one reload: if the
// chunk still fails right after reloading, the error screen shows instead of a
// reload loop. A later deploy (minutes or hours later) can recover again.

const RELOAD_KEY = "stale-chunk-reload-at";
const RELOAD_GUARD_MS = 30_000;

// Chrome, Firefox, Safari, and Vite's CSS preload wording respectively.
const STALE_CHUNK =
  /Failed to fetch dynamically imported module|error loading dynamically imported module|Importing a module script failed|Unable to preload CSS|ChunkLoadError/i;

export function isStaleChunkError(error: unknown): boolean {
  if (!error) return false;
  const text = error instanceof Error ? `${error.name}: ${error.message}` : String(error);
  return STALE_CHUNK.test(text);
}

let reloading = false;
let waitingForNetwork = false;

/** A reload for a stale chunk is already under way, so later errors on this page are its fallout. */
export function staleChunkReloadPending(): boolean {
  return reloading;
}

/** Reloads the page unless it was already reloaded for this a moment ago. Returns whether it did. */
export function reloadForStaleChunk(now = Date.now()): boolean {
  if (reloading) return true;
  // Offline, the chunk is not stale, it just cannot be fetched: a reload would
  // replace the whole Mini App with the browser's "no connection" page. The
  // error screen (with its retry) stays; once the network is back the page
  // reloads by itself, onto whatever build is current.
  if (typeof navigator !== "undefined" && navigator.onLine === false) {
    if (!waitingForNetwork) {
      waitingForNetwork = true;
      window.addEventListener(
        "online",
        () => {
          waitingForNetwork = false;
          reloadForStaleChunk();
        },
        { once: true },
      );
    }
    return false;
  }
  try {
    const last = Number(sessionStorage.getItem(RELOAD_KEY));
    if (last && now - last < RELOAD_GUARD_MS) return false;
    sessionStorage.setItem(RELOAD_KEY, String(now));
  } catch {
    // No sessionStorage (private mode, blocked): without the guard a reload
    // could loop, so leave it to the error screen.
    return false;
  }
  reloading = true;
  location.reload();
  return true;
}

/**
 * Client only: start the reload as soon as Vite reports a failed chunk. The
 * failure is not prevented: that would resolve the import to undefined and
 * crash the route with a misleading "reading 'component'" TypeError. The
 * original error reaches the error screen, which stays blank while the reload
 * is pending.
 */
export function installStaleChunkReload(): void {
  window.addEventListener("vite:preloadError", () => {
    reloadForStaleChunk();
  });
  guardRouterReloadOffline();
}

const ROUTER_RELOAD_KEY = "tanstack_router_reload:";

/**
 * TanStack Router reloads the page by itself when a lazy route chunk fails to
 * load, once per error (it marks `tanstack_router_reload:<message>` in
 * sessionStorage). Offline that reload swaps the whole Mini App for the
 * browser's "no connection" page. While offline the router is told the reload
 * already happened, so the failure reaches our error screen instead, which
 * says there is no network and reloads by itself once it is back.
 */
export function guardRouterReloadOffline(): void {
  try {
    const proto = Storage.prototype;
    const getItem = proto.getItem;
    proto.getItem = function (this: Storage, key: string) {
      if (
        typeof key === "string" &&
        key.startsWith(ROUTER_RELOAD_KEY) &&
        typeof navigator !== "undefined" &&
        navigator.onLine === false
      ) {
        if (this === window.sessionStorage) {
          reloadForStaleChunk();
          return "1";
        }
      }
      return getItem.call(this, key);
    };
  } catch {
    /* no Storage: nothing to guard */
  }
}
