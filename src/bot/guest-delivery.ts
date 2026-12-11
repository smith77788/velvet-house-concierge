import type { Api } from "grammy";
import { deliveryFailureOf } from "@/lib/bot-reachability";
import { logReplyDelivery, otherActiveBots, sendManagerReply } from "@/server/bot-reachability";
import { botApiFor } from "./bot-apis";

export type GuestDelivery<T> = { sent: T; api: Api; botId: number; viaUsername?: string };

/**
 * Deliver a manager's message to a guest. First through the manager's own bot;
 * when Telegram says that bot has no chat with the guest (they never started
 * it, or stopped it), through another of our bots (main or mirror) the guest
 * does talk to. `send` returns null when a message cannot go through `api`
 * (for example a copy of a message that lives in another bot's chat); the
 * returned function sends only after the confirmed-block check.
 */
export async function deliverToGuest<T>(
  me: { id: number; api: Api },
  guestChat: number,
  route: string,
  clientId: string,
  send: (api: Api, own: boolean) => (() => Promise<T>) | null,
): Promise<GuestDelivery<T>> {
  try {
    const sent = await sendManagerReply(me.id, guestChat, route, clientId, send(me.api, true)!);
    return { sent, api: me.api, botId: me.id };
  } catch (first) {
    const kind = deliveryFailureOf(first);
    if (kind !== "chat_not_found" && kind !== "blocked") throw first;
    const others = await otherActiveBots(guestChat, me.id).catch(() => []);
    for (const botId of others) {
      const entry = botApiFor(botId);
      if (!entry) continue;
      const attempt = send(entry.api, false);
      if (!attempt) continue;
      try {
        const sent = await sendManagerReply(botId, guestChat, route, clientId, attempt);
        logReplyDelivery(botId, guestChat, route, true, "delivered_via_other_bot", clientId);
        return { sent, api: entry.api, botId, viaUsername: entry.username() };
      } catch (alternate) {
        const failed = deliveryFailureOf(alternate);
        // A lost acknowledgement may hide an accepted send. Do not retry on a different bot.
        if (failed !== "blocked" && failed !== "chat_not_found" && failed !== "deactivated")
          throw alternate;
      }
    }
    throw first;
  }
}

/** The @username a reply went through when it was not the manager's own bot. */
export function viaOtherBot(d: GuestDelivery<unknown>, ownBotId: number): string | undefined {
  return d.botId === ownBotId ? undefined : (d.viaUsername ?? "другого бота");
}
