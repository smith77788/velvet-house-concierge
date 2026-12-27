import { GrammyError, type Transformer } from "grammy";
import { classifyDeliveryFailure } from "@/lib/bot-reachability";

// Observe actual deliveries. The caller binds hooks to one bot identity.
// Missing chats and deleted accounts are distinct from confirmed blocks.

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

/**
 * Telegram does not let the bot open a private chat: the person came into the
 * Mini App from a post or link and never pressed «Start». Not a block: the
 * message can still wait for them inside the app.
 */
export function isNoPrivateChatError(e: unknown): boolean {
  return isUnreachableError(e) && !isBotBlockedError(e);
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
  onBlocked: (userId: number, attemptStartedAt: Date) => Promise<unknown>;
  onActive: (userId: number, attemptStartedAt: Date) => Promise<unknown>;
  onUnavailable?: (
    userId: number,
    state: "chat_not_found" | "deactivated",
    attemptStartedAt: Date,
  ) => Promise<unknown>;
  /** Ids already known as blocked, loaded once at start. */
  loadBlocked?: () => Promise<number[]>;
};

/** Persist before returning, so the next reply or escalation sees the result.
 * No process-local block cache: another worker can observe an unblock. */
export function deliveryStatus(hooks: Hooks): Transformer {
  return async (prev, method, payload, signal) => {
    const attemptStartedAt = new Date();
    const res = await prev(method, payload, signal);
    const chatId = (payload as { chat_id?: unknown } | undefined)?.chat_id;
    // Positive ids are people; groups and channels are negative.
    if (typeof chatId !== "number" || chatId <= 0 || !DELIVERY_METHODS.has(method)) return res;
    if (!res.ok) {
      // Only an explicit block stops the manager's reply and SLA alerts.
      const state = classifyDeliveryFailure(res.error_code, res.description);
      if (state === "blocked") await hooks.onBlocked(chatId, attemptStartedAt).catch(() => {});
      else if (state === "chat_not_found" || state === "deactivated")
        await hooks.onUnavailable?.(chatId, state, attemptStartedAt).catch(() => {});
    } else {
      await hooks.onActive(chatId, attemptStartedAt).catch(() => {});
    }
    return res;
  };
}
