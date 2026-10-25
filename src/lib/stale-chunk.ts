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

/** A reload for a stale chunk is already under way, so later errors on this page are its fallout. */
export function staleChunkReloadPending(): boolean {
  return reloading;
}

/** Reloads the page unless it was already reloaded for this a moment ago. Returns whether it did. */
export function reloadForStaleChunk(now = Date.now()): boolean {
  if (reloading) return true;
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
 * Client only: recover from Vite's preload failures before they reach the UI.
 * A prevented failure resolves the import to undefined, so the route may still
 * crash until the reload lands; the error screen checks staleChunkReloadPending.
 */
export function installStaleChunkReload(): void {
  window.addEventListener("vite:preloadError", (event) => {
    if (reloadForStaleChunk()) event.preventDefault();
  });
}
