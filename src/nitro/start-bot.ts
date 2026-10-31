// Nitro v3 server plugin — runs ONCE at server startup (container boot),
// independent of the SSR request entry. This is the reliable place to launch
// the Telegram bot: unlike a side effect in the SSR server entry (src/server.ts),
// which Nitro may evaluate lazily on the first HTTP request, a plugin is
// executed when the Node server process initializes — so the bot starts even if
// nobody has opened the website yet.
//
// Registered via vite.config.ts → nitro.plugins. startBot() is idempotent
// (guarded by an internal `started` flag) and a no-op when BOT_TOKEN is unset,
// so running it here in addition to the server entry is safe.
import { definePlugin } from "nitro";

import { startBot } from "../bot";
import { registerShutdown } from "../server/shutdown";
import { registerProcessErrorHandlers } from "../server/alerts";
import { startBackups } from "../server/backup";
import { startPhotoEnhancer } from "../server/photo-enhance";
import { prepareSchemasAtBoot } from "../server/schema";
import { startPhotoHasher } from "../server/photo-hash";
import { startPrivacySweeper } from "../server/privacy";
import { startCryptoReconciliation } from "../server/crypto-pay";
import {
  broadcast,
  mirrorLeaderState,
  processRole,
  publishLeaderState,
  requestLeaderState,
} from "../server/cluster-ipc";
import { adoptBotStatus, getBotStatus } from "../bot/status";
import { getRelayMetrics } from "../bot/relay";
import { getJobHealth } from "../server/job-health";

export default definePlugin(() => {
  registerShutdown();
  registerProcessErrorHandlers();
  // A "web" process of a multi-process server (scripts/cluster.mjs) serves
  // pages only; the leader runs the bot and every job below.
  if (processRole() === "web") {
    mirrorLeaderState((state) => adoptBotStatus(state.bot));
    requestLeaderState();
    console.log("[boot] web process: pages only, the bot and jobs run in the leader");
    return;
  }
  // Create every table up front (see src/server/schema.ts). The launcher
  // starts the web processes once this is done, so they never race it.
  void prepareSchemasAtBoot().finally(() => broadcast("leader-ready"));
  publishLeaderState(() => ({
    bot: getBotStatus(),
    relay: getRelayMetrics(),
    jobs: getJobHealth(),
  }));
  startBackups();
  // Neural upscaling of profile photos, one at a time in the background.
  startPhotoEnhancer();
  // Fingerprints of new photos: the same picture in two profiles is flagged.
  startPhotoHasher(process.env.WEBAPP_URL?.trim().replace(/\/+$/, "") ?? "");
  // Disappearing conversations: messages past each guest's chosen lifetime.
  startPrivacySweeper();
  startCryptoReconciliation();
  console.log("[boot] nitro plugin — initializing Telegram bot…");
  try {
    startBot();
  } catch (e) {
    console.error("[bot] startBot() threw inside nitro plugin:", e);
  }
});
