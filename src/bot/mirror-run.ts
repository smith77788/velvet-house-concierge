import { Bot, API_CONSTANTS, GrammyError } from "grammy";
import { floodRetry } from "./flood-retry";
import { configureHandlers } from "./index";
import { recordBotError } from "./status";
import { unregisterBotApi } from "./bot-apis";
import { runsBackgroundWork } from "@/server/cluster-ipc";
import { activeMirrorTokens, noteMirrorError } from "@/server/mirror";
import { setMirrorTokens } from "@/server/mirror-tokens";

// Runs the guests' mirror bots: one long-polling Bot instance per active mirror
// token, each wired with the SAME handlers as the main bot (configureHandlers),
// so a mirror is a true alternate entrance to this one service — if the main
// bot is ever blocked, people still have a working door. Runs only in the
// leader process (one poller per token), reconciles with the database every
// minute, and is strictly isolated: a mirror that fails to start is recorded
// and skipped and never disturbs the main bot or the other mirrors.

type Live = { bot: Bot; token: string };
const live = new Map<number, Live>();
let stopping = false;

const holder = globalThis as typeof globalThis & {
  __velvetHouseMirrorTimer?: ReturnType<typeof setInterval>;
};

/** Start (and keep in sync) the mirror bots. Idempotent; leader-only. */
export function startMirrors(intervalMs = 60_000): void {
  if (!runsBackgroundWork()) return; // one poller per token: only the leader
  if (holder.__velvetHouseMirrorTimer) return;
  holder.__velvetHouseMirrorTimer = setInterval(() => void reconcile(), intervalMs);
  holder.__velvetHouseMirrorTimer.unref?.();
  void reconcile();
}

async function reconcile(): Promise<void> {
  if (stopping) return;
  let active: { botId: number; token: string }[];
  try {
    active = await activeMirrorTokens();
  } catch (e) {
    console.warn("[mirror] reconcile skipped:", (e as Error).message);
    return;
  }
  // Keep the leader's own auth cache in step immediately (every other process
  // refreshes on its own timer via startMirrorTokenSync).
  setMirrorTokens(active.map((m) => m.token));
  const wanted = new Map(active.map((m) => [m.botId, m.token] as const));

  // Stop mirrors that were switched off, removed, or had their token replaced.
  for (const [botId, cur] of [...live]) {
    if (wanted.get(botId) !== cur.token) {
      live.delete(botId);
      unregisterBotApi(botId);
      void cur.bot.stop().catch(() => {});
      console.log(`[mirror] stopped @${botId}`);
    }
  }
  // Start the ones that should be running and are not.
  for (const [botId, token] of wanted) {
    if (!live.has(botId)) void launch(botId, token);
  }
}

async function launch(botId: number, token: string): Promise<void> {
  if (stopping || live.has(botId)) return;
  const bot = new Bot(token);
  live.set(botId, { bot, token });
  try {
    // A 429 is waited out before any other layer sees it, as on the main bot.
    bot.api.config.use(floodRetry());
    configureHandlers(bot, { primary: false });
    bot.catch((err) => {
      recordBotError(err.error);
      if (err.error instanceof GrammyError && err.error.error_code === 409) {
        console.error(`[mirror] 409 Conflict for @${botId} — another process polls this token.`);
      } else {
        console.error(`[mirror] handler error @${botId}:`, err.error);
      }
    });
    await bot.api.deleteWebhook().catch(() => {});
    console.log(`[mirror] starting @${botId} (@${bot.botInfo?.username ?? "?"})…`);
    // bot.start() resolves only when polling stops; run it in the background.
    void bot
      .start({
        allowed_updates: [...API_CONSTANTS.DEFAULT_UPDATE_TYPES, "chat_member"],
        onStart: (info) => console.log(`[mirror] @${info.username} started (long polling).`),
      })
      .catch(async (e) => {
        live.delete(botId);
        unregisterBotApi(botId);
        recordBotError(e);
        await noteMirrorError(botId, (e as Error).message ?? String(e)).catch(() => {});
        console.error(`[mirror] polling failed for @${botId}:`, (e as Error).message);
      });
  } catch (e) {
    live.delete(botId);
    unregisterBotApi(botId);
    recordBotError(e);
    await noteMirrorError(botId, (e as Error).message ?? String(e)).catch(() => {});
    console.error(`[mirror] launch failed for @${botId}:`, (e as Error).message);
  }
}

/** Stop every mirror on shutdown so the next deployment takes over at once. */
export async function stopMirrors(): Promise<void> {
  stopping = true;
  const all = [...live.values()];
  for (const id of live.keys()) unregisterBotApi(id);
  live.clear();
  await Promise.all(
    all.map((m) => (m.bot.isRunning() ? m.bot.stop().catch(() => {}) : Promise.resolve())),
  );
}
