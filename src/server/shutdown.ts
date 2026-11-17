import { stopBot } from "@/bot";
import { stopMirrors } from "@/bot/mirror-run";
import { closeRelayQueues } from "@/bot/relay";
import { stopCrmAutomation } from "@/server/crm-automation";
import { closeDb } from "./db";
import { flushPendingRetries } from "./send-retry";

// Railway sends SIGTERM before replacing a deployment. The web server itself is
// closed gracefully by Nitro; here we release what would keep the old process
// alive: the bot's long polling (so the new process can take over the token
// without a 409 Conflict) and the database pool.

let registered = false;

/** Wait for `work`, but never longer than `ms`; a step that hangs must not eat the others' time. */
export function within(work: Promise<unknown>, ms: number, label: string): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const limit = new Promise<void>((resolve) => {
    timer = setTimeout(() => {
      console.warn(`[shutdown] ${label} still running after ${ms} ms, moving on`);
      resolve();
    }, ms);
  });
  return Promise.race([
    work.then(
      () => undefined,
      (e) => console.error(`[shutdown] ${label} failed:`, e),
    ),
    limit,
  ]).finally(() => clearTimeout(timer));
}

export function registerShutdown(): void {
  if (registered || typeof process === "undefined" || !process.once) return;
  registered = true;
  const onSignal = (signal: string) => {
    console.log(`[shutdown] ${signal} received — stopping bot and closing the database…`);
    // Safety net: never hang past Railway's grace period.
    setTimeout(() => process.exit(0), 10_000).unref();
    void (async () => {
      // Stop accepting Telegram updates first, then let persisted relay work
      // finish before the database pool is released.
      // Each step has its own limit, all well inside the 10 s safety net, so
      // a long CRM pass can no longer stop the relay queues from draining or
      // the pool from closing cleanly.
      await within(Promise.all([stopBot(), stopMirrors()]), 2_000, "bot");
      await Promise.all([
        within(stopCrmAutomation(), 3_000, "CRM automation"),
        within(closeRelayQueues(6_000), 6_500, "relay queues"),
        within(flushPendingRetries(4_000), 4_500, "queued deliveries"),
      ]);
      await within(closeDb(), 1_000, "database");
      console.log("[shutdown] bot, relay queues and database released.");
    })();
  };
  process.once("SIGTERM", () => onSignal("SIGTERM"));
  process.once("SIGINT", () => onSignal("SIGINT"));
}
