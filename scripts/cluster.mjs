// Production entry: one server process per CPU core in the same container.
//
//   WEB_CONCURRENCY unset/0/1 → the single server process, exactly as before.
//   WEB_CONCURRENCY=N (N ≥ 2) → N processes sharing $PORT. The first is the
//   "leader": it also runs the Telegram bot and the background jobs. The
//   others ("web") only serve pages. See src/server/cluster-ipc.ts.
//   WEB_CONCURRENCY=auto → one process per available core, at most 8.
//
// The launcher itself holds no app code. It restarts a process that dies
// (with a growing pause if it keeps dying), relays the processes' change
// notices to each other, and on SIGTERM (Railway replacing the deployment)
// passes the signal on and waits for every process to finish.
import cluster from "node:cluster";
import net from "node:net";
import os from "node:os";
import { fileURLToPath } from "node:url";

const ENTRY = new URL("../dist/server/index.mjs", import.meta.url);
const MAX_AUTO = 8;
const SHUTDOWN_GRACE_MS = 12_000;
const LEADER_READY_TIMEOUT_MS = 60_000;

export function parseConcurrency(raw, cores) {
  const value = String(raw ?? "")
    .trim()
    .toLowerCase();
  if (value === "auto") return Math.max(1, Math.min(MAX_AUTO, cores));
  const n = Number(value);
  if (!Number.isInteger(n) || n < 1) return 1;
  return Math.min(n, 32);
}

/** Pause before restarting a process that died `crashes` times in a row. */
export function restartDelayMs(crashes) {
  return Math.min(30_000, 1_000 * 2 ** Math.max(0, crashes - 1));
}

function availableCores() {
  return typeof os.availableParallelism === "function"
    ? os.availableParallelism()
    : os.cpus().length;
}

async function runPrimary(count) {
  const roles = new Map(); // worker.id → "leader" | "web"
  const crashes = { leader: 0, web: 0 };
  let stopping = false;
  let webStarted = false;

  const fork = (role) => {
    const worker = cluster.fork({ APP_ROLE: role });
    roles.set(worker.id, role);
    const startedAt = Date.now();
    worker.on("message", (message) => {
      if (!message || message.__tc !== 1) return;
      if (message.type === "leader-ready" && role === "leader") {
        startWeb();
        return;
      }
      // Relay a change notice to every other process.
      for (const other of Object.values(cluster.workers ?? {})) {
        if (other && other.id !== worker.id && other.isConnected()) {
          try {
            other.send(message);
          } catch {
            /* that process is exiting */
          }
        }
      }
    });
    worker.on("exit", (code, signal) => {
      roles.delete(worker.id);
      if (stopping) return;
      // A process that ran for a minute was healthy: start counting again.
      crashes[role] = Date.now() - startedAt > 60_000 ? 1 : crashes[role] + 1;
      const delay = restartDelayMs(crashes[role]);
      console.error(
        `[cluster] ${role} process ${worker.process.pid} exited (${signal ?? code}); restarting in ${delay} ms`,
      );
      setTimeout(() => {
        if (!stopping) fork(role);
      }, delay).unref();
    });
    return worker;
  };

  function startWeb() {
    if (webStarted || stopping) return;
    webStarted = true;
    for (let i = 1; i < count; i++) fork("web");
    console.log(`[cluster] ${count} server processes: 1 leader (bot, jobs) + ${count - 1} web`);
  }

  const shutdown = (signal) => {
    if (stopping) return;
    stopping = true;
    console.log(`[cluster] ${signal} received — stopping ${roles.size} server processes…`);
    const workers = Object.values(cluster.workers ?? {}).filter(Boolean);
    for (const w of workers) w.process.kill(signal);
    const deadline = setTimeout(() => {
      console.warn("[cluster] processes still running after the grace period, exiting");
      process.exit(0);
    }, SHUTDOWN_GRACE_MS);
    deadline.unref();
    const check = setInterval(() => {
      if (Object.keys(cluster.workers ?? {}).length === 0) {
        clearInterval(check);
        clearTimeout(deadline);
        console.log("[cluster] all server processes stopped.");
        process.exit(0);
      }
    }, 100);
  };
  process.once("SIGTERM", () => shutdown("SIGTERM"));
  process.once("SIGINT", () => shutdown("SIGINT"));

  // The leader first: it prepares the database tables, and web processes
  // starting together with it would race it creating them on a first deploy.
  fork("leader");
  setTimeout(startWeb, LEADER_READY_TIMEOUT_MS).unref();
}

async function main() {
  const count = parseConcurrency(process.env.WEB_CONCURRENCY, availableCores());
  if (cluster.isPrimary && count > 1) {
    await runPrimary(count);
    return;
  }
  if (cluster.isWorker) shareListeningPort();
  await import(ENTRY.href);
}

/**
 * Nitro's server (srvx) listens with `exclusive: true`, which in a cluster
 * worker means "bind your own socket": the first process gets the port and
 * the others silently get nothing, so every request lands on one process.
 * In a worker, listen through the launcher's shared socket instead, which
 * hands each new connection to the next process in turn.
 */
function shareListeningPort() {
  const listen = net.Server.prototype.listen;
  net.Server.prototype.listen = function (...args) {
    const [first] = args;
    if (first && typeof first === "object" && !Array.isArray(first) && first.exclusive) {
      args[0] = { ...first, exclusive: false };
    }
    return listen.apply(this, args);
  };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  await main();
}
