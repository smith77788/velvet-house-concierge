import { createServerFn } from "@tanstack/react-start";
import { deleteCookie, getCookie, setCookie } from "@tanstack/react-start/server";
import { z } from "zod";
import {
  bannedRequester,
  isAdminUser,
  isOwnerId,
  resolveUser,
  verifyInitData,
} from "@/server/telegram-auth";
import { dbAvailable } from "@/server/db";
import {
  audit,
  getMyProfile,
  setFavorites,
  trackTelegram,
  updateClient,
  upsertTelegramClient,
  type DBClient,
  type MyProfile,
  type TgProfile,
} from "@/server/crm";
import {
  readSession,
  signSession,
  verifyLoginWidget,
  LEGACY_SESSION_COOKIE,
  SESSION_COOKIE,
  SESSION_DAYS,
} from "@/server/client-session";
import { recordInterest, relayToAdmins } from "@/server/crm-plus";
import { escapeHtml, notifyAdmins } from "@/server/inquiry";
import { storeClientMessage } from "@/server/dialogs";
import { getBotStatus } from "@/bot/status";
import { publicBotId } from "@/lib/bot-id";
import {
  cancelMyRequest,
  leaveReview,
  myRequestDetails,
  rescheduleMyRequest,
  type MyRequestDetails,
} from "@/server/my-requests";

// The client's own side of the client base: "My profile" in the Mini App and
// on the website. Identity comes from signed Telegram data only: initData in
// the Mini App, or the Login Widget session cookie on the website.

const auth = z.object({ initData: z.string().max(8192).default("") });

function currentUser(initData: string): TgProfile | null {
  return resolveUser(initData);
}

function requireUser(initData: string): TgProfile {
  const u = currentUser(initData);
  if (!u) throw new Error("UNAUTHORIZED");
  if (!dbAvailable()) throw new Error("NO_DB");
  return u;
}

export type MeState =
  | {
      signedIn: false;
      botUsername: string | null;
      /** Numeric bot id (public, the part of the token before ":") for the website sign-in popup. */
      botId: number | null;
      dbReady: boolean;
    }
  | ({
      signedIn: true;
      dbReady: true;
      /** Set for owners and managers: "My profile" then shows the admin entry. */
      staff: { owner: boolean } | null;
      /** Per request: status history and the guest's own review. */
      requestDetails: Record<string, MyRequestDetails>;
    } & MyProfile);

export const meGet = createServerFn({ method: "POST" })
  .validator((d: unknown) => auth.parse(d))
  .handler(async ({ data }): Promise<MeState> => {
    const u = currentUser(data.initData);
    if (!u || !dbAvailable())
      return {
        signedIn: false,
        botUsername: getBotStatus().username,
        botId: publicBotId(),
        dbReady: dbAvailable(),
      };
    const staff = isAdminUser(u) ? { owner: isOwnerId(u.id) } : null;
    const profile = await getMyProfile(u);
    const requestDetails = await myRequestDetails(profile.leads);
    return { signedIn: true, dbReady: true, staff, requestDetails, ...profile };
  });

/** Rate a finished request from "My profile" (moderated before it is shown). */
export const meReview = createServerFn({ method: "POST" })
  .validator((d: unknown) =>
    auth
      .extend({
        leadId: z.string().guid(),
        rating: z.number().int().min(1).max(5),
        text: z.string().max(800).default(""),
      })
      .parse(d),
  )
  .handler(async ({ data }) => {
    const u = requireUser(data.initData);
    return leaveReview(u, data.leadId, data.rating, data.text);
  });

/** Cancel one's own open request from "My profile"; managers are told at once. */
export const meCancelRequest = createServerFn({ method: "POST" })
  .validator((d: unknown) =>
    auth
      .extend({ leadId: z.string().guid(), reason: z.string().trim().max(300).default("") })
      .parse(d),
  )
  .handler(async ({ data }) => {
    const u = requireUser(data.initData);
    return cancelMyRequest(u, data.leadId, data.reason);
  });

/** Move one's own open request to another day; managers are told at once. */
export const meRescheduleRequest = createServerFn({ method: "POST" })
  .validator((d: unknown) =>
    auth
      .extend({
        leadId: z.string().guid(),
        date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
      })
      .parse(d),
  )
  .handler(async ({ data }) => {
    const u = requireUser(data.initData);
    return rescheduleMyRequest(u, data.leadId, data.date);
  });

/** Website: sign in with the Telegram Login Widget. */
export const meLogin = createServerFn({ method: "POST" })
  .validator((d: unknown) =>
    z
      .object({
        id: z.number().int().positive(),
        first_name: z.string().max(256).optional(),
        last_name: z.string().max(256).optional(),
        username: z.string().max(64).optional(),
        photo_url: z.string().max(1024).optional(),
        auth_date: z.number().int(),
        hash: z.string().max(128),
      })
      .parse(d),
  )
  .handler(async ({ data }) => {
    const u = verifyLoginWidget(data);
    if (!u) return { ok: false as const };
    const token = signSession(u);
    if (!token) return { ok: false as const };
    setCookie(SESSION_COOKIE, token, {
      httpOnly: true,
      secure: true,
      sameSite: "lax",
      path: "/",
      maxAge: SESSION_DAYS * 86400,
    });
    if (dbAvailable()) await upsertTelegramClient(u, "сайт");
    return { ok: true as const };
  });

export const meLogout = createServerFn({ method: "POST" }).handler(async () => {
  deleteCookie(SESSION_COOKIE, { path: "/" });
  deleteCookie(LEGACY_SESSION_COOKIE, { path: "/" });
  return { ok: true as const };
});

const LOCALES = ["ru", "en", "ar"] as const;

export const meUpdate = createServerFn({ method: "POST" })
  .validator((d: unknown) =>
    auth
      .extend({
        patch: z.object({
          display_name: z.string().trim().max(120).optional(),
          phone: z.string().trim().max(40).optional(),
          email: z.string().trim().max(200).optional(),
          city: z.string().trim().max(120).optional(),
          preferred_contact: z.enum(["telegram", "whatsapp", "phone", "email", ""]).optional(),
          about: z.string().trim().max(2000).optional(),
          birthday: z
            .string()
            .regex(/^\d{4}-\d{2}-\d{2}$/)
            .nullable()
            .optional(),
          locale: z.enum(LOCALES).optional(),
          notify_status: z.boolean().optional(),
          notify_news: z.boolean().optional(),
        }),
      })
      .parse(d),
  )
  .handler(async ({ data }) => {
    const u = requireUser(data.initData);
    const id = await upsertTelegramClient(u, "приложение");
    const { phone, email, ...rest } = data.patch;
    await updateClient(
      id,
      {
        ...rest,
        // The client edits their main phone / e-mail; earlier ones stay in the
        // card for the manager.
        ...(phone !== undefined ? { phones: phone ? [phone] : [] } : {}),
        ...(email !== undefined ? { emails: email ? [email] : [] } : {}),
      },
      "клиент",
      "self_edit",
    );
    // The guest's own tap on «Присылать новости и приглашения» is marketing
    // consent with evidence; turning it off is a withdrawal.
    if (data.patch.notify_news !== undefined) {
      const { recordNewsConsent } = await import("@/server/marketing/consent");
      await recordNewsConsent(id, data.patch.notify_news);
    }
    return { ok: true as const };
  });

/** Send a short follow-up directly from the signed-in member centre. */
export const meSendMessage = createServerFn({ method: "POST" })
  .validator((d: unknown) =>
    auth
      .extend({
        text: z.string().trim().min(1).max(2000),
        idempotencyKey: z.string().trim().max(128).optional(),
      })
      .parse(d),
  )
  .handler(async ({ data }) => {
    const u = requireUser(data.initData);
    const id = await upsertTelegramClient(u, "приложение");
    const saved = await storeClientMessage(id, data.text, data.idempotencyKey);
    if (!saved.ok) return saved;
    if (!saved.duplicate) {
      const header =
        `💬 <b>Сообщение из приложения</b> · ${escapeHtml(u.first_name || u.username || "клиент")}` +
        (u.username ? ` @${escapeHtml(u.username)}` : "") +
        ` · <code>${u.id}</code>`;
      // Relayed like a bot message so a manager answers with a plain Reply;
      // fall back to a plain notice if the relay could not reach anyone.
      void relayToAdmins(id, header, data.text)
        .then((n) => (n ? n : notifyAdmins(`${header}\n\n${escapeHtml(data.text)}`)))
        .catch(() => notifyAdmins(`${header}\n\n${escapeHtml(data.text)}`));
    }
    return saved;
  });

export const meSyncFavorites = createServerFn({ method: "POST" })
  .validator((d: unknown) => auth.extend({ ids: z.array(z.string().max(64)).max(100) }).parse(d))
  .handler(async ({ data }) => {
    const u = currentUser(data.initData);
    if (!u || !dbAvailable()) return { ok: false as const };
    await setFavorites(u, data.ids);
    return { ok: true as const };
  });

/** Activity inside the Mini App: app open and viewed profiles. */
export const meTrack = createServerFn({ method: "POST" })
  .validator((d: unknown) =>
    auth
      .extend({
        kind: z.enum(["app_open", "profile_view"]),
        profileName: z.string().trim().max(120).optional(),
        profileId: z.string().guid().optional(),
        // Opened from a manager's personal selection ("sel:<id>").
        via: z
          .string()
          .regex(/^sel:[0-9a-f-]{36}$/i)
          .optional(),
      })
      .parse(d),
  )
  .handler(async ({ data }) => {
    const u = data.initData ? verifyInitData(data.initData) : null;
    // Admins are not clients: their own clicks stay out of the client base.
    if (!u || isAdminUser(u) || !dbAvailable()) return { ok: false as const };
    await trackTelegram(u, data.kind, {
      summary:
        data.kind === "profile_view" && data.profileName
          ? `Смотрел анкету: ${data.profileName}`
          : undefined,
    });
    if (data.kind === "app_open") {
      const { recordTouch, startParamOf } = await import("@/server/marketing/touch");
      const { splitPostMarker } = await import("@/lib/post-marker");
      // A post may tag the link with its key after a marker; count the open for
      // that post, then work with the clean base so referral and source
      // attribution behave exactly as before.
      const { base: startParam, postKey } = splitPostMarker(startParamOf(data.initData));
      if (postKey) {
        const { recordPostReach } = await import("@/server/post-reach");
        void recordPostReach(postKey, "open");
      }
      void recordTouch({ tgUserId: u.id }, startParam, "mini_app");
      // A catalogue button on a shared card opened the app with the sharer's
      // referral (profiles_<ref>, or a bare ref_<ref>). Credit it here, exactly
      // as the bot's /start did — so opening the catalogue directly, instead of
      // the bot's home screen, no longer loses the referral.
      const ref = /^(?:ref_|profiles_)([a-z2-9]{8})$/.exec(startParam ?? "");
      if (ref) {
        const { acceptReferral } = await import("@/server/loyalty");
        void acceptReferral(u.id, ref[1]).catch((e) =>
          console.error("[loyalty] app referral failed:", e),
        );
      }
    }
    if (data.kind === "profile_view" && data.profileId)
      await recordInterest(u, data.profileId, "view", data.via ?? null);
    return { ok: true as const };
  });

export type { DBClient };

/**
 * Whether this guest is fully blocked (src/server/client-ban.ts). The app then
 * shows one quiet «access closed» screen instead of a catalogue that would
 * fail on every tap. Mini App launch data, else the website session.
 */
export const meAccess = createServerFn({ method: "POST" })
  .validator((d: unknown) => z.object({ initData: z.string().max(8192).default("") }).parse(d))
  .handler(async ({ data }): Promise<{ closed: boolean }> => ({
    closed: bannedRequester(data.initData),
  }));
