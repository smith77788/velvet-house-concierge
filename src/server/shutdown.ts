import { stopBot } from "@/bot";
import { closeRelayQueues } from "@/bot/relay";
import { stopCrmAutomation } from "@/server/crm-automation";
import { closeDb } from "./db";

// Railway sends SIGTERM before replacing a deployment. The web server itself is
// closed gracefully by Nitro; here we release what would keep the old process
// alive: the bot's long polling (so the new process can take over the token
// without a 409 Conflict) and the database pool.

let registered = false;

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
      await stopBot();
      await stopCrmAutomation();
      await closeRelayQueues();
      await closeDb();
      console.log("[shutdown] bot, relay queues and database released.");
    })();
  };
  process.once("SIGTERM", () => onSignal("SIGTERM"));
  process.once("SIGINT", () => onSignal("SIGINT"));
}
