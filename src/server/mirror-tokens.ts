import { activeMirrorTokens } from "./mirror";

// A per-process cache of the active mirror-bot tokens, so the Mini App can
// authorize initData signed by a mirror bot (verifyInitDataDetailed tries the
// main BOT_TOKEN first, then these). Every server process keeps its own copy
// and refreshes it on a timer — HTTP requests for the Mini App can land on any
// worker, not only the leader that runs the bots. Tokens never leave the
// server: only their derived HMAC secret is used, and nothing here is logged.

const holder = globalThis as typeof globalThis & {
  __velvetHouseMirrorTokens?: string[];
  __velvetHouseMirrorTokenTimer?: ReturnType<typeof setInterval>;
};

/** The cached active mirror tokens (empty until the first sync, or without a DB). */
export function mirrorTokens(): string[] {
  return holder.__velvetHouseMirrorTokens ?? [];
}

/** Replace the cache (called by the sync and, in the leader, by the runner). */
export function setMirrorTokens(tokens: string[]): void {
  holder.__velvetHouseMirrorTokens = tokens;
}

async function refresh(): Promise<void> {
  try {
    const active = await activeMirrorTokens();
    setMirrorTokens(active.map((m) => m.token));
  } catch (e) {
    // Keep the last good cache on a transient DB error.
    console.warn("[mirror] token sync failed:", (e as Error).message);
  }
}

/**
 * Keep this process's mirror-token cache fresh. Idempotent: the timer is stored
 * on globalThis so repeated calls (several bundles, a /healthz self-heal) never
 * stack intervals. Safe to call when BOT_TOKEN or the database is absent.
 */
export function startMirrorTokenSync(intervalMs = 60_000): void {
  if (holder.__velvetHouseMirrorTokenTimer) return;
  holder.__velvetHouseMirrorTokenTimer = setInterval(() => void refresh(), intervalMs);
  holder.__velvetHouseMirrorTokenTimer.unref?.();
  void refresh();
}
