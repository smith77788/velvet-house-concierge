import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireOwner, requirePerm } from "@/server/telegram-auth";
import { dbAvailable, getProfileById, listPhotos } from "@/server/db";
import {
  REPORT_REASONS,
  getListing,
  getListingStats,
  getPartner,
  listOpenReports,
  listPendingListings,
  partnerKind,
  placementReport,
  EMPTY_PLACEMENT_REPORT,
  type ListingStats,
  type PlacementReport,
} from "@/server/listings";
import {
  PRODUCT_LABEL,
  approveListing,
  rejectListing,
  resolveReports,
} from "@/server/listing-actions";
import { uploadUrl } from "./catalog.server";
import { getContacts } from "@/server/model-chat";
import { contactLines, VISIBILITY_LABEL } from "./contacts";
import { readBoundedResponse } from "@/server/bounded-response";

// Web admin panel for paid self-placement: the same moderation and report
// decisions as the buttons on the bot's admin cards (src/server/listing-actions.ts).

export type PendingListing = {
  id: string;
  name: string;
  age: number;
  city: string;
  languages: string[];
  heightCm: number | null;
  bio: string;
  photos: string[];
  ownerKind: "model" | "agency" | null;
  ownerTitle: string | null;
  ownerId: number | null;
  modelId: number | null;
  hasDoc: boolean;
  ageVerifiedAt: string | null;
  /** Private contacts as readable lines, and who sees them. */
  contacts: string[];
  contactsVisibility: string | null;
};

export type PlacementOverview = {
  dbReady: boolean;
  stats: Omit<ListingStats, "recent"> | null;
  pending: PendingListing[];
  reports: {
    profileId: string;
    name: string;
    age: number;
    hidden: boolean;
    reasons: string[];
    count: number;
    lastAt: string;
  }[];
  payments: {
    at: string;
    who: string;
    product: string;
    stars: number;
    refunded: boolean;
    chargeId: string;
  }[];
};

export const LISTINGS_ADMIN_INIT_DATA_MAX_LENGTH = 16_384;
export const adminListingAuthInput = z.object({
  initData: z.string().max(LISTINGS_ADMIN_INIT_DATA_MAX_LENGTH),
});

export const adminPlacementOverview = createServerFn({ method: "POST" })
  .validator((d: unknown) => adminListingAuthInput.parse(d))
  .handler(async ({ data }): Promise<PlacementOverview> => {
    requirePerm(data.initData, "placement");
    if (!dbAvailable())
      return { dbReady: false, stats: null, pending: [], reports: [], payments: [] };
    const [stats, pendingRows, reports] = await Promise.all([
      getListingStats(),
      listPendingListings(),
      listOpenReports(),
    ]);
    const pending: PendingListing[] = [];
    for (const l of pendingRows) {
      const p = await getProfileById(l.id);
      if (!p) continue;
      const partner = l.owner_tg_id ? await getPartner(l.owner_tg_id) : null;
      const contacts = await getContacts(l.id);
      pending.push({
        id: l.id,
        name: p.name,
        age: p.age,
        city: p.city_slug,
        languages: p.languages,
        heightCm: p.height_cm,
        bio: p.bio,
        photos: (await listPhotos(l.id)).map((ph) => uploadUrl(ph.file_name)),
        ownerKind: partnerKind(l.owner_kind),
        ownerTitle: partner?.title ?? null,
        ownerId: l.owner_tg_id,
        modelId: l.model_tg_id,
        hasDoc: !!l.age_doc_file_id,
        ageVerifiedAt: l.age_verified_at ? new Date(l.age_verified_at).toISOString() : null,
        contacts: contacts ? contactLines(contacts) : [],
        contactsVisibility: contacts ? VISIBILITY_LABEL[contacts.visibility] : null,
      });
    }
    const { recent, ...counts } = stats;
    return {
      dbReady: true,
      stats: counts,
      pending,
      reports: reports.map((r) => ({
        profileId: r.profile_id,
        name: r.name,
        age: r.age,
        hidden: r.status !== "published",
        reasons: r.reasons.map((x) => REPORT_REASONS[x as keyof typeof REPORT_REASONS] ?? x),
        count: r.count,
        lastAt: new Date(r.last_at).toISOString(),
      })),
      payments: recent.map((r) => ({
        at: new Date(r.created_at).toISOString(),
        who: r.tg_username ? "@" + r.tg_username : String(r.tg_user_id),
        product: PRODUCT_LABEL[r.product] ?? r.product,
        stars: r.stars,
        refunded: r.status === "refunded",
        chargeId: r.charge_id,
      })),
    };
  });

const decideInput = z.object({
  initData: z.string().max(LISTINGS_ADMIN_INIT_DATA_MAX_LENGTH),
  id: z.string().guid(),
  action: z.enum(["ok", "free", "rej_photo", "rej_text", "rej_age"]),
});

export const adminPlacementDecide = createServerFn({ method: "POST" })
  .validator((d: unknown) => decideInput.parse(d))
  .handler(async ({ data }) => {
    const admin = requirePerm(data.initData, "placement");
    if (data.action === "ok" || data.action === "free") {
      return approveListing(data.id, admin.id, data.action === "free");
    }
    return rejectListing(data.id, data.action.slice(4) as "photo" | "text" | "age");
  });

const reportInput = z.object({
  initData: z.string().max(LISTINGS_ADMIN_INIT_DATA_MAX_LENGTH),
  id: z.string().guid(),
  action: z.enum(["back", "hide", "keep", "delete"]),
});

export const adminReportDecide = createServerFn({ method: "POST" })
  .validator((d: unknown) => reportInput.parse(d))
  .handler(async ({ data }) => {
    // Deleting a profile is owner-only everywhere else (adminDeleteProfile).
    if (data.action === "delete") requireOwner(data.initData);
    else requirePerm(data.initData, "placement");
    return resolveReports(data.id, data.action);
  });

/**
 * The 18+ document, fetched from Telegram on demand and passed straight to the
 * admin's screen. It is never written to disk or kept on the server.
 */
export const adminAgeDocument = createServerFn({ method: "POST" })
  .validator((d: unknown) => adminListingAuthInput.extend({ id: z.string().guid() }).parse(d))
  .handler(async ({ data }): Promise<{ dataUrl: string | null }> => {
    requirePerm(data.initData, "placement");
    const l = await getListing(data.id);
    const token = process.env.BOT_TOKEN?.trim();
    if (!l?.age_doc_file_id || l.moderation !== "pending" || !token) return { dataUrl: null };
    const meta = await fetch(
      `https://api.telegram.org/bot${token}/getFile?file_id=${encodeURIComponent(l.age_doc_file_id)}`,
      { signal: AbortSignal.timeout(10_000) },
    ).then((r) => r.json() as Promise<{ ok: boolean; result?: { file_path?: string } }>);
    const path = meta.ok ? meta.result?.file_path : undefined;
    if (!path) return { dataUrl: null };
    const res = await fetch(`https://api.telegram.org/file/bot${token}/${path}`, {
      signal: AbortSignal.timeout(15_000),
    });
    if (!res.ok) return { dataUrl: null };
    const type = /\.png$/i.test(path)
      ? "image/png"
      : /\.webp$/i.test(path)
        ? "image/webp"
        : /\.(?:jpe?g)$/i.test(path)
          ? "image/jpeg"
          : null;
    if (!type) return { dataUrl: null };
    const buf = await readBoundedResponse(res, 10 * 1024 * 1024);
    if (!buf) return { dataUrl: null };
    return { dataUrl: `data:${type};base64,${buf.toString("base64")}` };
  });

/** Placement money and funnel for the «Отчёты» tab. */
export const adminPlacementReport = createServerFn({ method: "POST" })
  .validator((d: unknown) =>
    adminListingAuthInput
      .extend({ days: z.union([z.literal(7), z.literal(30), z.literal(90)]) })
      .parse(d),
  )
  .handler(async ({ data }): Promise<PlacementReport> => {
    requirePerm(data.initData, "placement");
    if (!dbAvailable()) return EMPTY_PLACEMENT_REPORT;
    return placementReport(data.days);
  });
