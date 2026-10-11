import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { isAdminUser, verifyInitData } from "@/server/telegram-auth";
import { dbAvailable, listPhotosFor, listPrivateProfiles } from "@/server/db";
import { allowSubmission, notifyAdmins } from "@/server/inquiry";
import {
  CLUB_PLANS,
  clubPrices,
  createClubInvoiceLink,
  getMembership,
  getPlan,
  signedUploadUrl,
  accessRequestKeyboard,
  accessRequestText,
  type ClubPlanId,
} from "@/server/club";
import { mapProfile } from "./catalog.server";
import type { ProfileRow } from "./profiles";

export type ClubState = {
  plans: { id: ClubPlanId; days: number; stars: number }[];
  /** False when payments can't be taken (no DB or no bot token on the server). */
  available: boolean;
  /** Present only for a verified Telegram user. */
  membership: { active: boolean; expiresAt: string | null } | null;
};

const authInput = z.object({ initData: z.string().max(8192).default("") });

function paymentsConfigured(): boolean {
  return dbAvailable() && !!process.env.BOT_TOKEN?.trim();
}

export const getClubState = createServerFn({ method: "POST" })
  .validator((d: unknown) => authInput.parse(d))
  .handler(async ({ data }): Promise<ClubState> => {
    const prices = await clubPrices();
    const user = data.initData ? verifyInitData(data.initData) : null;
    let membership: ClubState["membership"] = null;
    if (user && dbAvailable()) {
      try {
        membership = await getMembership(user.id);
      } catch (e) {
        console.error("[club] getMembership failed:", e);
      }
    }
    return {
      plans: CLUB_PLANS.map((p) => ({ id: p.id, days: p.days, stars: prices[p.id] })),
      available: paymentsConfigured(),
      membership,
    };
  });

export type ClubInvoiceResult =
  | { ok: true; link: string }
  | { ok: false; reason: "unauthorized" | "unavailable" | "bad_plan" | "failed" };

export const createClubInvoice = createServerFn({ method: "POST" })
  .validator((d: unknown) => authInput.extend({ plan: z.string().max(16) }).parse(d))
  .handler(async ({ data }): Promise<ClubInvoiceResult> => {
    // The invoice is bound to the signed-in Telegram user: the bot only accepts
    // the payment from that same account.
    const user = verifyInitData(data.initData);
    if (!user) return { ok: false, reason: "unauthorized" };
    if (!paymentsConfigured()) return { ok: false, reason: "unavailable" };
    const plan = getPlan(data.plan);
    if (!plan) return { ok: false, reason: "bad_plan" };
    try {
      const stars = (await clubPrices())[plan.id];
      return { ok: true, link: await createClubInvoiceLink(plan, user.id, stars) };
    } catch (e) {
      console.error("[club] createInvoiceLink failed:", e);
      return { ok: false, reason: "failed" };
    }
  });

export type ClosedCatalog =
  { access: true; profiles: ProfileRow[] } | { access: false; count: number };

/**
 * The closed catalogue: profiles that never appear on the public site. Only
 * active club members (and admins) get the profiles, with signed photo URLs;
 * everyone else learns just how many there are.
 */
export const fetchClosedCatalog = createServerFn({ method: "POST" })
  .validator((d: unknown) => authInput.parse(d))
  .handler(async ({ data }): Promise<ClosedCatalog> => {
    if (!dbAvailable()) return { access: false, count: 0 };
    try {
      const profiles = await listPrivateProfiles();
      const user = data.initData ? verifyInitData(data.initData) : null;
      const allowed = !!user && (isAdminUser(user) || (await getMembership(user.id)).active);
      if (!allowed) return { access: false, count: profiles.length };
      const photos = await listPhotosFor(profiles.map((p) => p.id));
      return {
        access: true,
        profiles: profiles.map((p) => mapProfile(p, photos, signedUploadUrl)),
      };
    } catch (e) {
      console.error("[club] fetchClosedCatalog failed:", e);
      return { access: false, count: 0 };
    }
  });

/** Ask a manager for club access; admins get approve/decline buttons in the bot. */
export const requestClubAccess = createServerFn({ method: "POST" })
  .validator((d: unknown) => authInput.parse(d))
  .handler(async ({ data }): Promise<{ ok: boolean }> => {
    const user = verifyInitData(data.initData);
    if (!user) return { ok: false };
    if (!allowSubmission(`club:${user.id}`)) return { ok: false };
    const sent = await notifyAdmins(
      accessRequestText(user, "Mini App"),
      accessRequestKeyboard(user.id),
    );
    return { ok: sent > 0 };
  });
