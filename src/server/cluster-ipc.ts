// Several server processes in one container (scripts/cluster.mjs).
//
// Node renders pages on one CPU core, so one process tops out at roughly a
// hundred profile pages a second however large the Railway machine is. The
// cluster launcher runs WEB_CONCURRENCY processes that share the port:
//
//   - "leader" (exactly one): serves pages AND runs the Telegram bot and every
//     background job, as the single process always did;
//   - "web" (the rest): serve pages only.
//
// With WEB_CONCURRENCY unset or 1 there is no launcher role ("single"), and
// everything behaves exactly as before.
//
// Processes keep a few things in memory (settings, staff rights, cities, the
// bot's status). A change made in one process is announced to the others over
// the launcher's IPC channel, so an owner's edit in the admin panel shows on
// every page at once and the bot sees new rights immediately. Messages are
// plain JSON; nothing secret travels here.

export type ProcessRole = "single" | "leader" | "web";

export function processRole(env: { APP_ROLE?: string } = process.env): ProcessRole {
  return env.APP_ROLE === "leader" || env.APP_ROLE === "web" ? env.APP_ROLE : "single";
}

/** This process runs the bot and the background jobs. */
export function runsBackgroundWork(): boolean {
  return processRole() !== "web";
}

export type ClusterMessage = { __tc: 1; type: string; payload?: unknown };

export function isClusterMessage(value: unknown): value is ClusterMessage {
  return (
    !!value &&
    typeof value === "object" &&
    (value as { __tc?: unknown }).__tc === 1 &&
    typeof (value as { type?: unknown }).type === "string"
  );
}

type Handler = (payload: unknown) => void;
const g = globalThis as typeof globalThis & {
  __tcClusterHandlers?: Map<string, Set<Handler>>;
  __tcClusterListening?: boolean;
};
const handlers = (g.__tcClusterHandlers ??= new Map());

function listen(): void {
  if (g.__tcClusterListening || typeof process === "undefined" || !process.on) return;
  g.__tcClusterListening = true;
  process.on("message", (message: unknown) => {
    if (!isClusterMessage(message)) return;
    for (const handler of handlers.get(message.type) ?? []) {
      try {
        handler(message.payload);
      } catch (e) {
        console.error(`[cluster] handler for "${message.type}" failed:`, e);
      }
    }
  });
}

/** Run `handler` when another process announces `type`. Returns an unsubscribe. */
export function onBroadcast(type: string, handler: Handler): () => void {
  listen();
  let set = handlers.get(type);
  if (!set) handlers.set(type, (set = new Set()));
  set.add(handler);
  return () => set.delete(handler);
}

/**
 * Tell the other server processes about `type` (the sender itself is not
 * notified). A no-op in a single process or when the channel is closed.
 */
export function broadcast(type: string, payload?: unknown): void {
  if (processRole() === "single" || typeof process.send !== "function" || !process.connected) {
    return;
  }
  try {
    process.send({ __tc: 1, type, payload } satisfies ClusterMessage);
  } catch (e) {
    console.error(`[cluster] could not announce "${type}":`, e);
  }
}

// ---------- the leader's live state, mirrored in "web" processes ----------

/**
 * What the admin health panel and /readyz show about the bot and the
 * background jobs. Those live in the leader only; a web process shows the
 * leader's last report instead of its own empty state.
 */
export type LeaderState = {
  bot: unknown;
  relay: unknown;
  jobs: unknown;
  at: string;
};

const LEADER_STATE = "leader-state";
let mirrored: LeaderState | null = null;

/** The leader's last report, in a web process; null elsewhere or before the first. */
export function leaderState(): LeaderState | null {
  return processRole() === "web" ? mirrored : null;
}

/** In a web process: keep the leader's reports (and apply them via `apply`). */
export function mirrorLeaderState(apply?: (state: LeaderState) => void): void {
  if (processRole() !== "web") return;
  onBroadcast(LEADER_STATE, (payload) => {
    if (!payload || typeof payload !== "object") return;
    mirrored = payload as LeaderState;
    apply?.(mirrored);
  });
}

/**
 * In the leader: report `read()` to the web processes whenever it changes,
 * checking every `everyMs`. Returns a stop function.
 */
export function publishLeaderState(
  read: () => Omit<LeaderState, "at">,
  everyMs = 2_000,
): () => void {
  if (processRole() !== "leader") return () => {};
  let last = "";
  const tick = () => {
    try {
      const state = read();
      const json = JSON.stringify(state, (key, value) =>
        key === "capturedAt" ? undefined : value,
      );
      if (json === last) return;
      last = json;
      broadcast(LEADER_STATE, { ...state, at: new Date().toISOString() });
    } catch (e) {
      console.error("[cluster] leader state report failed:", e);
    }
  };
  tick();
  const timer = setInterval(tick, everyMs);
  timer.unref?.();
  // A newly started web process asks for the current state.
  const off = onBroadcast("leader-state-request", () => {
    last = "";
    tick();
  });
  return () => {
    clearInterval(timer);
    off();
  };
}

/** In a web process at boot: ask the leader for its state right away. */
export function requestLeaderState(): void {
  if (processRole() === "web") broadcast("leader-state-request");
}
