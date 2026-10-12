import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { getBotStatus } from "@/bot/status";
import { dbAvailable } from "@/server/db";
import {
  loyaltyLadder,
  loyaltyState,
  refLink,
  type LoyaltyLevel,
  type LoyaltyState,
} from "@/server/loyalty";
import { verifyInitData } from "@/server/telegram-auth";

export type LadderStep = { id: LoyaltyLevel; name: string; min: number; perks: string };

export type LoyaltyPage = {
  ladder: LadderStep[];
  /** The bot's username, for "open in Telegram" outside the Mini App. */
  bot: string | null;
  me:
    | { ok: true; state: LoyaltyState; link: string | null }
    | { ok: false; reason: "no_telegram" | "unavailable" };
};

/** The public ladder of statuses and, for a Telegram guest, their own status and link. */
export const getLoyaltyPage = createServerFn({ method: "POST" })
  .validator((d: unknown) =>
    z
      .object({
        initData: z.string().max(8192).default(""),
        locale: z.string().max(8).default("ru"),
      })
      .parse(d),
  )
  .handler(async ({ data }): Promise<LoyaltyPage> => {
    const bot = getBotStatus().username ?? null;
    const ladder = await loyaltyLadder(data.locale).catch(() => []);
    const user = data.initData ? verifyInitData(data.initData) : null;
    if (!user) return { ladder, bot, me: { ok: false, reason: "no_telegram" } };
    if (!dbAvailable()) return { ladder, bot, me: { ok: false, reason: "unavailable" } };
    try {
      const state = await loyaltyState(user.id, data.locale);
      return {
        ladder,
        bot,
        me: { ok: true, state, link: bot ? refLink(bot, state.refCode) : null },
      };
    } catch (e) {
      console.error("getLoyaltyPage failed:", e);
      return { ladder, bot, me: { ok: false, reason: "unavailable" } };
    }
  });
