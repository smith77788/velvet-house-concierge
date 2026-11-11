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
import {
  GIFT_LINK_DAYS,
  PASS_DAYS,
  PASS_LINK_DAYS,
  createPass,
  encodeGiftPayload,
  giftLink,
  giftShareUrl,
  giftStats,
  passQuota,
  type GiftStats,
} from "@/server/gifts";
import { getBotStatus } from "@/bot/status";
import { GT } from "@/bot/gifts";
import { guestLocale } from "@/server/inquiry";

// Mini App side of anonymous gifts and guest passes (see src/server/gifts.ts).

export type GiftState = {
  /** False when payments can't be taken (no DB or no bot token on the server). */
  available: boolean;
  /** Gift prices in Stars (a gift always opens every city). */
  prices: Record<ClubPlanId, number>;
  /** The signed-in guest's pass quota; null without access or outside Telegram. */
  passes: { left: number; total: number; scope: string } | null;
  /** The guest has access, but only from a gift or a pass: it can't be handed on. */
  passesBlocked: boolean;
  passDays: number;
  linkDays: { gift: number; pass: number };
  /** Telegram's limit for one Stars payment: dearer gifts aren't offered. */
  starsMax: number;
};

const authInput = z.object({ initData: z.string().max(8192).default("") });

function configured(): boolean {
  return dbAvailable() && !!process.env.BOT_TOKEN?.trim();
}

export const getGiftState = createServerFn({ method: "POST" })
  .validator((d: unknown) => authInput.parse(d))
  .handler(async ({ data }): Promise<GiftState> => {
    const all = await clubPrices();
    const prices = Object.fromEntries(
      CLUB_PLANS.map((p) => [p.id, priceFor(all, p, ALL_CITIES)]),
    ) as Record<ClubPlanId, number>;
    let passes: GiftState["passes"] = null;
    let passesBlocked = false;
    const user = data.initData ? verifyInitData(data.initData) : null;
    if (user && dbAvailable()) {
      try {
        const q = await passQuota(user.id);
        if (q.scope) passes = { left: q.left, total: q.total, scope: q.scope };
        passesBlocked = q.blocked === "not_paid";
      } catch (e) {
        console.error("[gifts] passQuota failed:", e);
      }
    }
    return {
      available: configured(),
      prices,
      passes,
      passesBlocked,
      passDays: PASS_DAYS,
      linkDays: { gift: GIFT_LINK_DAYS, pass: PASS_LINK_DAYS },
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

export type GuestPassResult =
  | { ok: true; link: string | null; share: string | null; left: number }
  | {
      ok: false;
      reason: "unauthorized" | "unavailable" | "no_access" | "not_paid" | "limit" | "failed";
    };

export const createGuestPass = createServerFn({ method: "POST" })
  .validator((d: unknown) => authInput.parse(d))
  .handler(async ({ data }): Promise<GuestPassResult> => {
    const user = verifyInitData(data.initData);
    if (!user) return { ok: false, reason: "unauthorized" };
    if (!configured()) return { ok: false, reason: "unavailable" };
    try {
      const res = await createPass(user.id);
      // Guest passes are switched off: the Mini App treats it as unavailable.
      if (!res.ok)
        return { ok: false, reason: res.reason === "disabled" ? "unavailable" : res.reason };
      const bot = getBotStatus().username;
      const link = bot ? giftLink(bot, res.code) : null;
      // The same link in the bot chat, so it isn't lost when the app is closed.
      if (link) {
        await new Api(process.env.BOT_TOKEN!.trim())
          .sendMessage(user.id, GT[guestLocale(user.language_code)].passFromApp(link), {
            link_preview_options: { is_disabled: true },
          })
          .catch((e) => console.warn("[gifts] pass link not sent:", (e as Error).message));
      }
      return {
        ok: true,
        link,
        share: link ? giftShareUrl(link, "pass", guestLocale(user.language_code)) : null,
        left: res.left,
      };
    } catch (e) {
      console.error("[gifts] createPass failed:", e);
      return { ok: false, reason: "failed" };
    }
  });

/** Admin reports: gifts and passes for the same period as the dashboard. */
export const adminGiftStats = createServerFn({ method: "POST" })
  .validator((d: unknown) => authInput.extend({ days: z.number().int().min(1).max(366) }).parse(d))
  .handler(async ({ data }): Promise<GiftStats> => {
    requirePerm(data.initData, "placement");
    return giftStats(data.days);
  });
