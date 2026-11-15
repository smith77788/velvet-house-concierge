import { BotError, type Bot } from "grammy";
import type { Update } from "grammy/types";

// Updates used to be handled strictly one after another (grammY's simple long
// polling). One guest dictating an evening (speech-to-text plus an AI reading,
// up to 20 s each) froze the bot for everybody, and a Stars payment arriving
// meanwhile failed: Telegram cancels a pre-checkout that isn't answered in 10 s.
//
// Now every chat has its own queue: updates of one chat still run in order
// (a tap is never handled before the message it belongs to), different chats
// run side by side. The number of updates in progress is capped, so a burst
// slows getUpdates down instead of piling up unbounded work.

/** Updates of one chat (or one person, when there's no chat) share a key. */
export function updateKey(update: Update): string {
  const u = update as Update & Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
  const chatId =
    u.message?.chat?.id ??
    u.edited_message?.chat?.id ??
    u.channel_post?.chat?.id ??
    u.edited_channel_post?.chat?.id ??
    u.business_message?.chat?.id ??
    u.edited_business_message?.chat?.id ??
    u.callback_query?.message?.chat?.id ??
    u.my_chat_member?.chat?.id ??
    u.chat_member?.chat?.id ??
    u.chat_join_request?.chat?.id ??
    u.message_reaction?.chat?.id;
  if (chatId !== undefined) return `c:${chatId}`;
  // Inline queries, payments, polls: per person. A private chat's id equals
  // the user's id, so a pre-checkout and the payment message that follows it
  // land in the same queue.
  const fromId =
    u.callback_query?.from?.id ??
    u.inline_query?.from?.id ??
    u.chosen_inline_result?.from?.id ??
    u.pre_checkout_query?.from?.id ??
    u.shipping_query?.from?.id ??
    u.poll_answer?.user?.id;
  if (fromId !== undefined) return `c:${fromId}`;
  return `u:${update.update_id}`;
}

export type UpdateScheduler = {
  /** Updates accepted but not finished yet. */
  pending(): number;
  /** Wait until everything accepted so far is done, but no longer than `ms`. */
  drain(ms: number): Promise<boolean>;
};

export const MAX_IN_FLIGHT = 64;

/**
 * Replace the bot's sequential batch handling with per-chat queues. Errors go
 * to `onError` exactly like `bot.catch` would get them; one failing update
 * never stops the next one in its chat.
 */
export function runChatsConcurrently(
  bot: Bot,
  onError: (err: BotError) => unknown,
  maxInFlight = MAX_IN_FLIGHT,
): UpdateScheduler {
  const tails = new Map<string, Promise<void>>();
  const inFlight = new Set<Promise<void>>();

  const handle = async (update: Update): Promise<void> => {
    try {
      await bot.handleUpdate(update);
    } catch (err) {
      try {
        if (err instanceof BotError) await onError(err);
        else console.error("[bot] unable to handle update:", err);
      } catch (e) {
        console.error("[bot] error handler failed:", e);
      }
    }
  };

  const schedule = (update: Update) => {
    const key = updateKey(update);
    const run = (tails.get(key) ?? Promise.resolve()).then(() => handle(update));
    tails.set(key, run);
    inFlight.add(run);
    void run.finally(() => {
      inFlight.delete(run);
      if (tails.get(key) === run) tails.delete(key);
    });
  };

  // grammY's polling loop calls this.handleUpdates(batch) and fetches the next
  // batch once it resolves; an own property shadows the sequential one.
  const internals = bot as unknown as {
    handleUpdates: (updates: Update[]) => Promise<void>;
    lastTriedUpdateId: number;
  };
  internals.handleUpdates = async (updates) => {
    for (const update of updates) {
      while (inFlight.size >= maxInFlight) await Promise.race(inFlight);
      // bot.stop() confirms everything up to here, as grammY itself does.
      internals.lastTriedUpdateId = update.update_id;
      schedule(update);
    }
  };

  return {
    pending: () => inFlight.size,
    async drain(ms) {
      if (inFlight.size === 0) return true;
      let timer: ReturnType<typeof setTimeout> | undefined;
      const timeout = new Promise<false>((r) => {
        timer = setTimeout(() => r(false), ms);
      });
      const done = (async () => {
        while (inFlight.size > 0) await Promise.allSettled([...inFlight]);
        return true as const;
      })();
      return Promise.race([done, timeout]).finally(() => clearTimeout(timer));
    },
  };
}
