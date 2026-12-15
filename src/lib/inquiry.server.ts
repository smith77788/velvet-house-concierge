import { createServerFn } from "@tanstack/react-start";
import { refreshAutoTexts } from "@/server/auto-messages";
import { requestClientIp } from "@/server/client-ip";
import { z } from "zod";
import { bannedRequester, isAdminUser, sessionUser, verifyInitData } from "@/server/telegram-auth";
import { isDayKey, todayKey } from "./calendar";
import { inquiryDateProblem } from "./inquiry-date";
import {
  allowSubmissionDistributed,
  deliverInquiry,
  getInquiryTimelineForUser,
  notifyClient,
  escapeHtml,
} from "@/server/inquiry";
import { dbAvailable, getProfileById, type DBProfile } from "@/server/db";
import { canView, getAccess } from "@/server/club";
import { inquirySchema } from "./inquiry.schemas";
import { priceGuideLabel, priceGuideOf } from "./price-guide";
import { buildRequestReceipt } from "@/server/request-receipt";
import { hasPublicUpdateDate } from "./freshness";

export type SubmitInquiryResult =
  /**
   * track: a t.me link that ties a website request to the guest's Telegram.
   * tracked: the request is already tied to the guest's Telegram (Mini App, or
   * signed in on the website) and shows in "My requests".
   */
  | { ok: true; track?: string; tracked?: boolean }
  | { ok: false; reason: "rate_limited" | "undeliverable" | "bad_date" };

const input = inquirySchema.extend({
  // Signed Telegram initData (empty on the website). Used only to attribute the
  // lead to a verified Telegram user; never required.
  initData: z.string().max(8192).default(""),
  // Honeypot: hidden from people, filled in by naive bots.
  website: z.string().max(200).default(""),
  // Campaign code the website visitor arrived with (?c=…), for attribution.
  campaign: z
    .string()
    .regex(/^[a-z0-9_-]{1,40}$/)
    .nullish(),
});

/**
 * Submit an inquiry from the website or the Mini App, regardless of how the
 * Mini App was opened (reply keyboard, inline button, menu button, direct link).
 */
export const submitInquiry = createServerFn({ method: "POST" })
  .validator((d: unknown) => input.parse(d))
  .handler(async ({ data }): Promise<SubmitInquiryResult> => {
    const { initData, website, campaign, ...inquiry } = data;
    // Pretend success to bots so they don't retry with a different payload.
    if (website.trim()) return { ok: true };
    // A fully blocked guest is not let through as an "anonymous" request.
    if (bannedRequester(initData)) return { ok: false, reason: "undeliverable" };

    // Mini App launch data, else the website's Telegram sign-in: either way
    // the request lands in the guest's "My requests" and its updates reach them.
    const user = initData ? verifyInitData(initData) : sessionUser();
    // A day already gone (typed by hand, or a stale draft) would have managers
    // chase a meeting that cannot happen; one day of slack covers midnight.
    // Checked before the rate limit: fixing the date must not use up the
    // guest's few attempts and end in "too many requests".
    if (inquiryDateProblem(inquiry.date, todayKey(), 1)) return { ok: false, reason: "bad_date" };
    const ip = requestClientIp();
    if (!(await allowSubmissionDistributed(user ? `tg:${user.id}` : `ip:${ip}`))) {
      return { ok: false, reason: "rate_limited" };
    }
    if (dbAvailable() && inquiry.profileId && /^[0-9a-f-]{36}$/i.test(inquiry.profileId)) {
      const profile = await getProfileById(inquiry.profileId).catch(() => null);
      if (!profile || profile.status !== "published" || !hasPublicUpdateDate(profile.updated_at))
        return { ok: false, reason: "undeliverable" };
    }
    // The managers see the profile's real name, not whatever the page sent.
    inquiry.profileName = await canonicalProfileName(inquiry.profileId, inquiry.profileName);

    const result = await deliverInquiry(inquiry, user ?? undefined, initData ? "Mini App" : "сайт");
    // A guest writing from the Mini App also gets a confirmation in the bot chat.
    if (result.ok && user && !result.duplicate) {
      await refreshAutoTexts();
      const receipt = await buildRequestReceipt("received", inquiry);
      await notifyClient(user.id, receipt.text, receipt.replyMarkup);
    }
    if (!result.ok) return { ok: false, reason: "undeliverable" };
    if (campaign && result.leadId) {
      const { recordLeadTouch } = await import("@/server/marketing/touch");
      await recordLeadTouch(result.leadId, campaign);
    }
    if (user) return { ok: true, tracked: true };
    // From the website: offer to follow the request in Telegram.
    if (result.leadId) {
      const track = await trackLinkFor(result.leadId).catch(() => null);
      if (track) return { ok: true, track };
    }
    return { ok: true };
  });

/**
 * The booked profile's name as stored, when the id points at one; otherwise
 * (placeholder catalogue, profile deleted meanwhile, no database) the name the
 * page sent, so the request still says who it was about.
 */
async function canonicalProfileName(
  profileId: string | null | undefined,
  sent: string | null | undefined,
): Promise<string | null> {
  if (!profileId || !dbAvailable() || !/^[0-9a-f-]{36}$/i.test(profileId)) return sent ?? null;
  const profile = await getProfileById(profileId).catch(() => null);
  return profile?.name || sent || null;
}

async function trackLinkFor(leadId: string): Promise<string | null> {
  const { createTrackToken, trackLink } = await import("@/server/lead-track");
  const { getBotStatus } = await import("@/bot/status");
  const bot = getBotStatus().username;
  if (!bot) return null;
  const token = await createTrackToken(leadId);
  return token ? trackLink(bot, token) : null;
}

export type RequestPriceResult =
  | { ok: true; reachable: boolean }
  | { ok: false; reason: "not_telegram" | "rate_limited" | "undeliverable" };

export const getInquiryTimeline = createServerFn({ method: "POST" })
  .validator((d: unknown) =>
    z.object({ initData: z.string().max(8192), leadId: z.string().guid() }).parse(d),
  )
  .handler(async ({ data }) => {
    const user = verifyInitData(data.initData);
    if (!user) return { ok: false as const, timeline: [] as const };
    return {
      ok: true as const,
      timeline: await getInquiryTimelineForUser(data.leadId, user.id),
    };
  });

const priceInput = z.object({
  initData: z.string().max(8192),
  profileId: z.string().trim().max(64),
  profileName: z.string().trim().max(120),
  city: z.string().trim().max(120).default(""),
  /** Day picked in the availability calendar (YYYY-MM-DD). */
  date: z.string().refine(isDayKey).nullish(),
  locale: z.string().max(8).default("ru"),
});

/**
 * "Узнать стоимость" from the Mini App (or the website, signed in with
 * Telegram): the request reaches the managers at once, with no message for
 * the guest to confirm. Needs a known Telegram user (an anonymous website
 * guest is unknown, so the client opens a chat instead).
 * `reachable` is false when the guest has no @username, i.e. a manager cannot
 * write first; the client then also opens the chat with a draft.
 */
/** "\nGuide price: from 30 000 ₽ for 2 hours" for a profile with a guide, else "". */
async function priceGuideLine(
  profileId: string,
  locale: string,
  knownProfile?: DBProfile | null,
): Promise<string> {
  try {
    if (!/^[0-9a-f-]{36}$/i.test(profileId)) return "";
    const p = knownProfile === undefined ? await getProfileById(profileId) : knownProfile;
    const guide = p && priceGuideOf(p.price_from, p.price_currency, p.price_unit);
    if (!guide) return "";
    const label = locale === "ru" ? "Ориентир" : locale === "ar" ? "سعر استرشادي" : "Guide price";
    return `\n${label}: ${escapeHtml(priceGuideLabel(guide, locale))}`;
  } catch {
    return "";
  }
}

export const requestPrice = createServerFn({ method: "POST" })
  .validator((d: unknown) => priceInput.parse(d))
  .handler(async ({ data }): Promise<RequestPriceResult> => {
    // Mini App launch data, else the website's Telegram sign-in.
    if (bannedRequester(data.initData)) return { ok: false, reason: "undeliverable" };
    const user = data.initData ? verifyInitData(data.initData) : sessionUser();
    if (!user) return { ok: false, reason: "not_telegram" };
    if (!(await allowSubmissionDistributed(`tg:${user.id}`)))
      return { ok: false, reason: "rate_limited" };

    // Never trust the profile name/city supplied by the client. When the
    // database is available, resolve the canonical published profile and
    // enforce the same paid/private-catalogue boundary as profile viewing.
    let profile: DBProfile | null = null;
    let profileName = data.profileName;
    let city = data.city;
    if (dbAvailable()) {
      if (!/^[0-9a-f-]{36}$/i.test(data.profileId)) return { ok: false, reason: "undeliverable" };
      profile = await getProfileById(data.profileId);
      if (!profile || profile.status !== "published" || !hasPublicUpdateDate(profile.updated_at))
        return { ok: false, reason: "undeliverable" };
      if (profile.private && !isAdminUser(user)) {
        const locations = profile.locations?.map((location) => location.city_slug).filter(Boolean);
        const citySlugs = [...new Set(locations?.length ? locations : [profile.city_slug])];
        if (!canView(await getAccess(user.id), citySlugs))
          return { ok: false, reason: "undeliverable" };
      }
      profileName = profile.name;
      city = profile.city_slug;
    }

    const guest = [user.first_name, user.last_name].filter(Boolean).join(" ").trim().slice(0, 120);
    const inquiry = inquirySchema.parse({
      profileId: data.profileId,
      profileName,
      name: guest.length >= 2 ? guest : "Гость",
      city: city.length >= 2 ? city : "не указан",
      date: data.date ?? null,
      method: "telegram",
      contact: user.username ? `@${user.username}` : `Telegram ID ${user.id}`,
      notes: "Запрос стоимости по анкете (кнопка «Узнать стоимость»).",
      locale: data.locale,
    });
    const result = await deliverInquiry(
      inquiry,
      user,
      `${data.initData ? "Mini App" : "сайт"} · Узнать стоимость`,
    );
    if (!result.ok) return { ok: false, reason: "undeliverable" };
    if (!result.duplicate) await refreshAutoTexts();
    if (!result.duplicate) {
      const receipt = await buildRequestReceipt(
        "price_requested",
        { profileName, city, date: data.date, method: "telegram", locale: data.locale },
        await priceGuideLine(data.profileId, data.locale, profile),
      );
      await notifyClient(user.id, receipt.text, receipt.replyMarkup);
    }
    return { ok: true, reachable: Boolean(user.username) };
  });
