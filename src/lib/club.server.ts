import { Api } from "grammy";
import { placeManualOrder } from "@/server/manual-order";
import { loadProfileChecks } from "@/server/profile-checks";
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { isAdminUser, resolveUser, verifyInitData } from "@/server/telegram-auth";
import { dbAvailable, listPhotosFor, listPrivateProfiles } from "@/server/db";
import {
  allowSubmissionDistributed,
  escapeHtml,
  guestLocale,
  notifyAdmins,
} from "@/server/inquiry";
import { sendToGuest } from "@/server/guest-message";
import {
  ALL_CITIES,
  CLUB_PLANS,
  canView,
  clubPrices,
  STARS_INVOICE_MAX,
  starsPayable,
  splitStars,
  nextPart,
  openPartSet,
  openPartSets,
  createClubPartInvoiceLink,
  createClubInvoiceLink,
  noteCheckout,
  getAccess,
  ownsForever,
  offeredPlan,
  planToSell,
  isValidScope,
  priceFor,
  manualClubOptions,
  manualOrderClientText,
  orderCode,
  signedUploadUrl,
  accessRequestKeyboard,
  accessRequestText,
  allowAccessRequest,
  type AccessGrant,
  type ClubPlanId,
  type AccessScope,
  type ClubPrices,
  type ManualClubOptions,
  type ManualPaymentMethod,
} from "@/server/club";
import { CITIES } from "@/lib/cities";
import { mapProfile } from "./catalog.server";
import { listEffectiveProfileServices } from "@/server/profile-services";
import type { EffectiveProfileService } from "./profile-services";
import { MANUAL_METHOD_LABEL, MANUAL_PAYMENT_METHODS } from "./payment-methods";
import { listChatFlags, type PublicChatFlags } from "@/server/model-chat";
import { listPublicTrust, type PublicTrust } from "@/server/trust";
import { createCryptoInvoice, cryptoPrices } from "@/server/crypto-pay";
import { activeDiscount, priceForGuest } from "@/server/club-promo";
import type { ProfileRow } from "./profiles";

function dbProfileCitySlugs(profile: { city_slug: string; locations?: { city_slug: string }[] }) {
  const locations = profile.locations?.map((location) => location.city_slug).filter(Boolean) ?? [];
  return [...new Set(locations.length ? locations : [profile.city_slug].filter(Boolean))];
}

export type ClubState = {
  plans: { id: ClubPlanId; days: number }[];
  /** Stars per plan: for all cities, and for any single city. */
  prices: ClubPrices;
  /** Telegram's limit for one Stars payment: a dearer plan is paid in several. */
  starsMax: number;
  /** Plans this guest started paying in parts and hasn't finished. */
  partSets: { plan: ClubPlanId; scope: AccessScope; total: number; parts: number; paid: number }[];
  /** Manager-confirmed payment prices for RUB and crypto. */
  manual: ManualClubOptions;
  /** Dollar prices for automatic crypto payment, per scope tier and plan; empty when off. */
  crypto: Record<"all" | "city", Record<string, number>>;
  /** False when payments can't be taken (no DB or no bot token on the server). */
  available: boolean;
  /** The verified user's activated promo code; Stars invoices are discounted by it. */
  promo: { code: string; pct: number } | null;
  /** The verified Telegram user's active access ("all" or city slugs). */
  access: AccessGrant[];
  /**
   * Signed in on the website with Telegram (no Mini App): crypto, transfer and
   * "ask a manager" work right on the page; only Stars need the bot.
   */
  siteSignedIn: boolean;
};

const authInput = z.object({ initData: z.string().max(8192).default("") });
const scopeField = z
  .string()
  .max(48)
  .default(ALL_CITIES)
  .refine((s) => isValidScope(s), "unknown city");

function paymentsConfigured(): boolean {
  return dbAvailable() && !!process.env.BOT_TOKEN?.trim();
}

export const getClubState = createServerFn({ method: "POST" })
  .validator((d: unknown) => authInput.parse(d))
  .handler(async ({ data }): Promise<ClubState> => {
    const prices = await clubPrices();
    const manual = await manualClubOptions();
    const firstCity = CITIES[0]?.slug;
    const crypto = {
      all: await cryptoPrices(ALL_CITIES).catch(() => ({})),
      city: firstCity ? await cryptoPrices(firstCity).catch(() => ({})) : {},
    };
    // Mini App launch data, or the website's Telegram sign-in: a member who
    // signed in on the site sees the access they paid for in the bot.
    const user = resolveUser(data.initData);
    let access: AccessGrant[] = [];
    let promo: ClubState["promo"] = null;
    let partSets: ClubState["partSets"] = [];
    if (user && dbAvailable()) {
      try {
        promo = await activeDiscount(user.id);
        access = await getAccess(user.id);
        partSets = (await openPartSets(user.id)).map((s) => ({
          plan: s.plan.id,
          scope: s.scope,
          total: s.total,
          parts: s.parts,
          paid: s.paid.length,
        }));
      } catch (e) {
        console.error("[club] getAccess failed:", e);
      }
    }
    return {
      plans: CLUB_PLANS.map((p) => ({ id: p.id, days: p.days })),
      prices,
      starsMax: STARS_INVOICE_MAX,
      partSets,
      manual,
      crypto,
      promo,
      available: paymentsConfigured(),
      access,
      siteSignedIn: !!user && !data.initData,
    };
  });

export type ClubInvoiceResult =
  /** part/parts: this invoice is one of several (the price is above one invoice's limit). */
  | { ok: true; link: string; part?: number; parts?: number }
  | { ok: false; reason: "unauthorized" | "unavailable" | "bad_plan" | "failed" };

export const createClubInvoice = createServerFn({ method: "POST" })
  .validator((d: unknown) =>
    authInput.extend({ plan: z.string().max(16), scope: scopeField }).parse(d),
  )
  .handler(async ({ data }): Promise<ClubInvoiceResult> => {
    // The invoice is bound to the signed-in Telegram user: the bot only accepts
    // the payment from that same account.
    const user = verifyInitData(data.initData);
    if (!user) return { ok: false, reason: "unauthorized" };
    if (!paymentsConfigured()) return { ok: false, reason: "unavailable" };
    const plan = await planToSell(data.plan, user.id, data.scope);
    if (!plan) return { ok: false, reason: "bad_plan" };
    // Access forever is bought once: a second checkout would only take the money.
    if (plan.id === "forever" && (await ownsForever(user.id, data.scope)))
      return { ok: false, reason: "bad_plan" };
    try {
      const { stars } = await priceForGuest(
        user.id,
        priceFor(await clubPrices(), plan, data.scope),
      );
      if (!starsPayable(stars)) {
        // Several invoices: go on with an unfinished set, or start one at today's price.
        const open = await openPartSet(user.id, plan, data.scope);
        const set = open && splitStars(open.total).length === open.parts ? open : null;
        if (!set) await noteCheckout(user.id, plan, data.scope);
        const total = set?.total ?? stars;
        const part = set ? nextPart(set) : 1;
        const link = await createClubPartInvoiceLink(
          plan,
          data.scope,
          user.id,
          total,
          part,
          guestLocale(user.language_code),
        );
        return { ok: true, link, part, parts: splitStars(total).length };
      }
      await noteCheckout(user.id, plan, data.scope);
      const lang = guestLocale(user.language_code);
      return {
        ok: true,
        link: await createClubInvoiceLink(plan, data.scope, user.id, stars, lang),
      };
    } catch (e) {
      console.error("[club] createInvoiceLink failed:", e);
      return { ok: false, reason: "failed" };
    }
  });

export type CryptoClubInvoiceResult =
  | { ok: true; url: string }
  | { ok: false; reason: "unauthorized" | "unavailable" | "bad_plan" | "failed" };

/** An invoice on the crypto provider's page; access opens by itself once it is paid. */
export const createCryptoClubInvoice = createServerFn({ method: "POST" })
  .validator((d: unknown) =>
    authInput.extend({ plan: z.string().max(16), scope: scopeField }).parse(d),
  )
  .handler(async ({ data }): Promise<CryptoClubInvoiceResult> => {
    // The provider's page works in any browser: a member signed in on the
    // website pays there too (the grant is tied to the Telegram id either way).
    const user = resolveUser(data.initData);
    if (!user) return { ok: false, reason: "unauthorized" };
    const plan = offeredPlan(data.plan);
    if (!plan || (await ownsForever(user.id, data.scope))) return { ok: false, reason: "bad_plan" };
    if (!(await allowSubmissionDistributed(`crypto:${user.id}`)))
      return { ok: false, reason: "failed" };
    try {
      const res = await createCryptoInvoice({
        userId: user.id,
        username: user.username ?? null,
        plan,
        scope: data.scope,
      });
      if (res.ok) return { ok: true, url: res.url };
      return { ok: false, reason: res.reason === "failed" ? "failed" : "unavailable" };
    } catch (e) {
      console.error("[club] crypto invoice failed:", e);
      return { ok: false, reason: "failed" };
    }
  });

export type ManualClubOrderResult =
  | {
      ok: true;
      orderId: string;
      /** Short code the guest puts in the transfer comment (the same one the bot names). */
      code: string;
      amount: string;
      method: ManualPaymentMethod;
      details: string;
    }
  | {
      ok: false;
      reason: "unauthorized" | "unavailable" | "bad_plan" | "not_configured" | "failed";
    };

/** Create a manager-confirmed RUB/crypto order using prices and requisites from admin settings. */
export const requestManualClubPayment = createServerFn({ method: "POST" })
  .validator((d: unknown) =>
    authInput
      .extend({
        plan: z.string().max(16),
        scope: scopeField,
        method: z.enum(MANUAL_PAYMENT_METHODS),
      })
      .parse(d),
  )
  .handler(async ({ data }): Promise<ManualClubOrderResult> => {
    // Mini App launch data, or the website's Telegram sign-in.
    const user = resolveUser(data.initData);
    if (!user) return { ok: false, reason: "unauthorized" };
    if (!paymentsConfigured()) return { ok: false, reason: "unavailable" };
    const plan = offeredPlan(data.plan);
    if (!plan || (await ownsForever(user.id, data.scope))) return { ok: false, reason: "bad_plan" };
    try {
      const placed = await placeManualOrder(
        user,
        plan,
        data.scope,
        data.method,
        data.initData ? "Mini App" : "сайт",
      );
      if (!placed) return { ok: false, reason: "not_configured" };
      const { order, notified: sent } = placed;
      // The same details in the bot chat, so the guest can answer with the receipt there.
      await sendToGuest(
        new Api(process.env.BOT_TOKEN!.trim()),
        user.id,
        manualOrderClientText(order, escapeHtml, guestLocale(user.language_code)),
        { parse_mode: "HTML" },
      ).catch((e) => console.warn("[club] order details not sent to guest:", (e as Error).message));
      return sent
        ? {
            ok: true,
            orderId: order.id,
            code: orderCode(order.id),
            amount: order.amount,
            method: order.method,
            details: order.details,
          }
        : { ok: false, reason: "failed" };
    } catch (e) {
      console.error("[club] manual payment order failed:", e);
      return { ok: false, reason: "failed" };
    }
  });

export type ClosedCatalog = {
  /** Profiles the user may open (paid cities; every city for "all" or admins). */
  profiles: ProfileRow[];
  /** Locked profiles per city slug: only counts, never names or photos. */
  locked: Record<string, number>;
  /**
   * A glimpse of locked profiles without anything that identifies a person:
   * no name, photo, link or description; only age, city, height and languages.
   */
  teasers: LockedTeaser[];
  /** Totals over every locked profile: what the payment opens, in numbers. */
  lockedStats?: { profiles: number; photos: number; videoChecked: number };
};

export type LockedTeaser = {
  age: number;
  city: string;
  heightCm: number | null;
  languages: string[];
  isNew: boolean;
  top: boolean;
  /** How many photos open with the profile (a count, never the photos). */
  photos?: number;
  /** The agency has an approved video check of this person. */
  videoChecked?: boolean;
  /** Ready to travel to another city or country. */
  travel?: boolean;
};

const TEASER_LIMIT = 12;

/**
 * The closed catalogue: profiles that never appear on the public site. A user
 * gets the profiles of the cities they have access to, with signed photo URLs;
 * for every other city they learn only how many profiles are there.
 */
export const fetchClosedCatalog = createServerFn({ method: "POST" })
  .validator((d: unknown) => authInput.parse(d))
  .handler(async ({ data }): Promise<ClosedCatalog> => {
    const empty: ClosedCatalog = { profiles: [], locked: {}, teasers: [] };
    if (!dbAvailable()) return empty;
    try {
      const all = await listPrivateProfiles();
      // Same identity as getClubState: Mini App launch data or the site sign-in.
      const user = resolveUser(data.initData);
      const grants: AccessGrant[] = !user
        ? []
        : isAdminUser(user)
          ? [{ scope: ALL_CITIES, expiresAt: "" }]
          : await getAccess(user.id);
      const open = all.filter((p) => canView(grants, dbProfileCitySlugs(p)));
      const locked: Record<string, number> = {};
      for (const p of all) {
        for (const city of dbProfileCitySlugs(p)) {
          if (!canView(grants, city)) locked[city] = (locked[city] ?? 0) + 1;
        }
      }
      const now = Date.now();
      const lockedProfiles = all.filter((p) => !canView(grants, dbProfileCitySlugs(p)));
      // Counts only: nothing here can lead back to a person.
      const lockedIds = lockedProfiles.map((p) => p.id);
      const photoCount = new Map<string, number>();
      const lockedChecks = new Map<string, { videoAt: string | null }>();
      if (lockedIds.length) {
        const [lockedPhotos, checksOfLocked] = await Promise.all([
          listPhotosFor(lockedIds).catch(() => []),
          loadProfileChecks(lockedIds).catch(() => new Map()),
        ]);
        for (const ph of lockedPhotos)
          photoCount.set(ph.profile_id, (photoCount.get(ph.profile_id) ?? 0) + 1);
        for (const [id, c] of checksOfLocked) lockedChecks.set(id, c);
      }
      const lockedStats = {
        profiles: lockedProfiles.length,
        photos: [...photoCount.values()].reduce((a, b) => a + b, 0),
        videoChecked: lockedIds.filter((id) => !!lockedChecks.get(id)?.videoAt).length,
      };
      const teasers: LockedTeaser[] = lockedProfiles.slice(0, TEASER_LIMIT).map((p) => ({
        photos: photoCount.get(p.id) ?? 0,
        videoChecked: !!lockedChecks.get(p.id)?.videoAt,
        travel: !!p.travel_available,
        age: p.age,
        city: dbProfileCitySlugs(p).find((c) => !canView(grants, c)) ?? p.city_slug,
        heightCm: p.height_cm,
        languages: (p.languages ?? []).slice(0, 3),
        isNew: now - new Date(p.created_at).getTime() < 7 * 86_400_000,
        top: !!p.top_until && new Date(p.top_until).getTime() > now,
      }));
      const photos = open.length ? await listPhotosFor(open.map((p) => p.id)) : [];
      // A failing trust table shows badges as unverified, never an empty
      // closed catalogue to a guest who has paid for it.
      const trust = await listPublicTrust(open.map((p) => p.id)).catch((e) => {
        console.error("[club] listPublicTrust failed:", e);
        return new Map<string, PublicTrust>();
      });
      const flags = await listChatFlags(open.map((p) => p.id)).catch((e) => {
        console.error("[club] listChatFlags failed:", e);
        return new Map<string, PublicChatFlags>();
      });
      const checks = await loadProfileChecks(open.map((p) => p.id));
      const services = await listEffectiveProfileServices(open.map((p) => p.id)).catch((e) => {
        console.error("[club] listEffectiveProfileServices failed:", e);
        return new Map<string, EffectiveProfileService[]>();
      });
      return {
        profiles: open.map((p) =>
          mapProfile(
            p,
            photos,
            signedUploadUrl,
            trust.get(p.id),
            flags.get(p.id),
            checks.get(p.id),
            services.get(p.id),
          ),
        ),
        locked,
        teasers,
        lockedStats,
      };
    } catch (e) {
      console.error("[club] fetchClosedCatalog failed:", e);
      return empty;
    }
  });

/** Ask a manager for access; admins get approve/decline buttons in the bot. */
export const requestClubAccess = createServerFn({ method: "POST" })
  .validator((d: unknown) => authInput.extend({ scope: scopeField }).parse(d))
  .handler(async ({ data }): Promise<{ ok: boolean }> => {
    // Mini App launch data, or the website's Telegram sign-in.
    const user = resolveUser(data.initData);
    if (!user) return { ok: false };
    if (!(await allowSubmissionDistributed(`club:${user.id}`))) return { ok: false };
    // Already with the managers: the guest sees "sent", admins get no duplicate.
    if (!(await allowAccessRequest(user.id))) return { ok: true };
    try {
      const sent = await notifyAdmins(
        accessRequestText(user, data.initData ? "Mini App" : "сайт", data.scope),
        accessRequestKeyboard(user.id, data.scope),
        "placement",
      );
      return { ok: sent > 0 };
    } catch (e) {
      // A broken Telegram admin notification must not turn the server action
      // into a 500 in the Mini App. notifyAdmins normally absorbs delivery
      // failures, but keep this boundary defensive for configuration/runtime
      // errors as well.
      console.error("[club] access request notification failed:", e);
      return { ok: false };
    }
  });
