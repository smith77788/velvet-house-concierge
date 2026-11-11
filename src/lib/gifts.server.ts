import { Api } from "grammy";
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { verifyInitData, requirePerm } from "@/server/telegram-auth";
import { dbAvailable } from "@/server/db";
import {
  ALL_CITIES,
  CLUB_PLANS,
  clubPrices,
  STARS_INVOICE_MAX,
  starsPayable,
  offeredPlan,
  priceFor,
  type ClubPlanId,
} from "@/server/club";
import { GIFT_LINK_DAYS, encodeGiftPayload, giftStats, type GiftStats } from "@/server/gifts";
import { GT } from "@/bot/gifts";
import { guestLocale } from "@/server/inquiry";

// Mini App side of anonymous gifts (see src/server/gifts.ts).

export type GiftState = {
  /** False when payments can't be taken (no DB or no bot token on the server). */
  available: boolean;
  /** Gift prices in Stars (a gift always opens every city). */
  prices: Record<ClubPlanId, number>;
  /** How long a bought gift link stays valid. */
  linkDays: number;
  /** Telegram's limit for one Stars payment: dearer gifts aren't offered. */
  starsMax: number;
};

const authInput = z.object({ initData: z.string().max(8192).default("") });

function configured(): boolean {
  return dbAvailable() && !!process.env.BOT_TOKEN?.trim();
}

export const getGiftState = createServerFn({ method: "POST" })
  .validator((d: unknown) => authInput.parse(d))
  .handler(async (): Promise<GiftState> => {
    const all = await clubPrices();
    const prices = Object.fromEntries(
      CLUB_PLANS.map((p) => [p.id, priceFor(all, p, ALL_CITIES)]),
    ) as Record<ClubPlanId, number>;
    return {
      available: configured(),
      prices,
      linkDays: GIFT_LINK_DAYS,
      starsMax: STARS_INVOICE_MAX,
    };
  });

export type GiftInvoiceResult =
  | { ok: true; link: string }
  | { ok: false; reason: "unauthorized" | "unavailable" | "bad_plan" | "stars_limit" | "failed" };

export const createGiftInvoice = createServerFn({ method: "POST" })
  .validator((d: unknown) => authInput.extend({ plan: z.string().max(16) }).parse(d))
  .handler(async ({ data }): Promise<GiftInvoiceResult> => {
    const user = verifyInitData(data.initData);
    if (!user) return { ok: false, reason: "unauthorized" };
    if (!configured()) return { ok: false, reason: "unavailable" };
    const plan = offeredPlan(data.plan);
    if (!plan) return { ok: false, reason: "bad_plan" };
    try {
      const stars = priceFor(await clubPrices(), plan, ALL_CITIES);
      // A gift is one invoice: above Telegram's limit it isn't sold for Stars.
      if (!starsPayable(stars)) return { ok: false, reason: "stars_limit" };
      const t = GT[guestLocale(user.language_code)];
      const title = t.invoiceTitle(plan.id);
      // Stars invoices must omit provider_token: use the raw method (see createClubInvoiceLink).
      const link = await new Api(process.env.BOT_TOKEN!.trim()).raw.createInvoiceLink({
        title,
        description: t.invoiceAboutApp,
        payload: encodeGiftPayload(plan, user.id, stars),
        currency: "XTR",
        prices: [{ label: title, amount: stars }],
      });
      return { ok: true, link };
    } catch (e) {
      console.error("[gifts] createInvoiceLink failed:", e);
      return { ok: false, reason: "failed" };
    }
  });

/** Admin reports: gifts for the same period as the dashboard. */
export const adminGiftStats = createServerFn({ method: "POST" })
  .validator((d: unknown) => authInput.extend({ days: z.number().int().min(1).max(366) }).parse(d))
  .handler(async ({ data }): Promise<GiftStats> => {
    requirePerm(data.initData, "placement");
    return giftStats(data.days);
  });
