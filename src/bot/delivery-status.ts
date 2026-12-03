import { GrammyError, type Transformer } from "grammy";
import { isUnreachableDescription } from "@/lib/bot-reachability";

// «Активен или заблокировал бота»: every message the bot sends to a person
// tells us. A 403 «bot was blocked by the user» (or a deleted account) marks
// the client as blocked in the CRM; the next message that gets through clears
// the mark. Before, the mark was set only by Telegram's my_chat_member update
// (which is not always delivered, e.g. while the bot was restarting) and by a
// couple of features, so the status in the card was often wrong.

/** Telegram's answer for a person who stopped the bot or deleted their account. */
export function isBlockedDescription(code: number | undefined, description = ""): boolean {
  return code === 403 && /blocked by the user|user is deactivated/i.test(description);
}

/** The same check for a thrown error. */
export function isBotBlockedError(e: unknown): boolean {
  return e instanceof GrammyError && isBlockedDescription(e.error_code, e.description);
}

/** A person who cannot receive messages at all: blocked, deleted or never started. */
export function isUnreachableError(e: unknown): boolean {
  return (
    e instanceof GrammyError &&
    (e.error_code === 403 || /chat not found|user not found/i.test(e.description))
  );
}

const DELIVERY_METHODS = new Set([
  "sendMessage",
  "sendPhoto",
  "sendVideo",
  "sendAnimation",
  "sendDocument",
  "sendMediaGroup",
  "sendVoice",
  "sendAudio",
  "sendVideoNote",
  "sendSticker",
  "sendLocation",
  "sendContact",
  "sendInvoice",
  "copyMessage",
  "forwardMessage",
]);

type Hooks = {
  onBlocked: (userId: number) => Promise<unknown>;
  onActive: (userId: number) => Promise<unknown>;
  /** Ids already known as blocked, loaded once at start. */
  loadBlocked?: () => Promise<number[]>;
};

/**
 * API transformer: watches the outcome of every send to a private chat. Only
 * ids known as blocked are written back on success, so a normal send costs no
 * database query.
 */
export function deliveryStatus(hooks: Hooks): Transformer {
  const blocked = new Set<number>();
  void hooks
    .loadBlocked?.()
    .then((ids) => ids.forEach((id) => blocked.add(id)))
    .catch(() => {});
  return async (prev, method, payload, signal) => {
    const res = await prev(method, payload, signal);
    const chatId = (payload as { chat_id?: unknown } | undefined)?.chat_id;
    // Positive ids are people; groups and channels are negative.
    if (typeof chatId !== "number" || chatId <= 0) return res;
    if (!res.ok) {
      // Blocked, deleted or «chat not found»: the guest cannot get messages,
      // so reminders and SLA alerts about them stop (see reminders.ts).
      if (isUnreachableDescription(res.error_code, res.description) && !blocked.has(chatId)) {
        blocked.add(chatId);
        if (blocked.size > 200_000) blocked.clear();
        void hooks.onBlocked(chatId).catch(() => {});
      }
    } else if (DELIVERY_METHODS.has(method) && blocked.has(chatId)) {
      blocked.delete(chatId);
      void hooks.onActive(chatId).catch(() => {});
    }
    return res;
  };
}
