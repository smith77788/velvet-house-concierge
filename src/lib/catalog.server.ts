import { isExplicit, stripExplicit } from "@/lib/explicit-terms";
import { priceGuideOf } from "./price-guide";
import { createServerFn } from "@tanstack/react-start";
import { PLACEHOLDER_PROFILES, type ProfileChecks, type ProfileRow } from "./profiles";
import { loadProfileChecks } from "@/server/profile-checks";
import { getBotStatus } from "@/bot/status";
import { channelUrl } from "@/server/channel";
import { isTopNow } from "./profile-top";
import { contentFromSettings, DEFAULT_CONTENT, type SiteContent } from "./site-content";
import {
  dbAvailable,
  listProfiles,
  listPhotosFor,
  getSettings,
  type DBProfile,
  type DBPhoto,
} from "@/server/db";
import { listPublicTrust, type PublicTrust } from "@/server/trust";
import { listChatFlags, type PublicChatFlags } from "@/server/model-chat";
import { normalizeProfileLocations } from "./profile-locations";
import { listEffectiveProfileServices, listProfileServiceCatalog } from "@/server/profile-services";
import { serviceIsExplicit, type EffectiveProfileService } from "./profile-services";

/** Explicit opt-in is required for demo inventory in production. */
export function demoCatalogEnabled(
  env: { NODE_ENV?: string; DEMO_CATALOG?: string } = process.env,
): boolean {
  if (env.DEMO_CATALOG === "true") return true;
  if (env.DEMO_CATALOG === "false") return false;
  return env.NODE_ENV !== "production";
}

// A stored photo is either a local file on the Railway volume (served at
// /uploads/<name>) or an absolute URL added manually from the admin panel.
export const uploadUrl = (fileName: string) =>
  /^https?:\/\//i.test(fileName) ? fileName : `/uploads/${fileName}`;

export function mapProfile(
  p: DBProfile,
  photos: DBPhoto[],
  url: (fileName: string) => string = uploadUrl,
  trust: PublicTrust = { status: "unverified", role: null },
  flags?: PublicChatFlags,
  checks?: ProfileChecks,
  includedServices: EffectiveProfileService[] = [],
): ProfileRow {
  const gallery = photos
    .filter((ph) => ph.profile_id === p.id)
    .sort((a, b) => a.sort_order - b.sort_order)
    .map((ph) => url(ph.file_name));
  return {
    id: p.id,
    name: p.name,
    age: p.age,
    status: p.status,
    citySlug: p.city_slug,
    languages: p.languages ?? [],
    interests: (p.interests ?? []).filter((item) => !isExplicit(item)),
    // Stored text written before the stricter wording rules: explicit
    // sentences and items are cut on the way out, the rest stays.
    shortIntro: stripExplicit(p.short_intro),
    bio: stripExplicit(p.bio),
    heightCm: p.height_cm ?? null,
    weightKg: p.weight_kg ?? null,
    bust: p.bust ?? "",
    measurements: p.measurements ?? "",
    details: Array.isArray(p.details)
      ? p.details.filter((item) => !isExplicit(item?.label) && !isExplicit(item?.value))
      : [],
    priceGuide: priceGuideOf(p.price_from, p.price_currency, p.price_unit),
    updatedAt: p.updated_at ? new Date(p.updated_at).toISOString() : null,
    availability: p.availability,
    travelAvailable: p.travel_available,
    featured: p.featured,
    top: isTopNow(p),
    heroImageUrl: gallery[0] ?? null,
    gallery,
    locations: normalizeProfileLocations(
      p.locations?.map((location) => ({
        citySlug: location.city_slug,
        primary: location.is_primary,
        order: location.sort_order,
      })),
      p.city_slug,
    ),
    ...(p.private ? { closed: true } : {}),
    ownerKind: p.owner_kind ?? null,
    trustStatus: trust.status,
    trustRole: trust.role,
    trustReviewedAt: trust.reviewedAt ?? null,
    trustValidUntil: trust.validUntil ?? null,
    ...(checks ? { checks } : {}),
    ...(flags?.chat ? { chat: true } : {}),
    ...(flags?.contacts ? { contactsVisibility: flags.contacts } : {}),
    includedServices: includedServices.filter((service) => !serviceIsExplicit(service)),
  };
}

/** Public catalogue. Demo records are available only in local/explicit demo mode. */
export const fetchCatalog = createServerFn({ method: "GET" }).handler(
  async (): Promise<ProfileRow[]> => {
    if (!dbAvailable()) return demoCatalogEnabled() ? PLACEHOLDER_PROFILES : [];
    try {
      return await loadCatalogShared();
    } catch (first) {
      // One quick retry: after a Postgres restart or a dropped connection the
      // first query fails and the next succeeds. Without it a shared profile
      // link answers 404 and the catalogue shows "no profiles".
      console.warn("fetchCatalog failed, retrying:", first);
      await new Promise((r) => setTimeout(r, 300));
      try {
        return await loadCatalog();
      } catch (e) {
        // A live site whose database hiccups must not start offering the demo
        // profiles to real guests: show the honest empty state instead.
        console.error("fetchCatalog failed:", e);
        return [];
      }
    }
  },
);

/** Public, owner-edited service catalogue used by the quick-match flow. */
export const fetchServiceCatalog = createServerFn({ method: "GET" }).handler(async () => {
  return (await listProfileServiceCatalog()).filter(
    (service) => service.enabled && !serviceIsExplicit(service),
  );
});

let catalogInFlight: Promise<ProfileRow[]> | null = null;

/**
 * Requests that arrive while the catalogue is being read share that read:
 * a burst of guests (an ad, a channel post) costs one set of queries, not
 * one per page. Nothing is kept once it resolves, so edits show at once.
 */
function loadCatalogShared(): Promise<ProfileRow[]> {
  catalogInFlight ??= loadCatalog().finally(() => {
    catalogInFlight = null;
  });
  return catalogInFlight;
}

async function loadCatalog(): Promise<ProfileRow[]> {
  const profiles = await listProfiles({ onlyPublished: true });
  // An empty production catalogue is an honest operational state. Never
  // replace it with fictional people once a real database is configured.
  if (profiles.length === 0) return [];
  const ids = profiles.map((p) => p.id);
  const [photos, trust, flags, checks, services] = await Promise.all([
    listPhotosFor(ids),
    // Trust badges and the chat button are extras: a failing table must
    // show profiles as unverified / without chat, not empty the catalogue.
    listPublicTrust(ids).catch((e) => {
      console.error("listPublicTrust failed:", e);
      return new Map<string, PublicTrust>();
    }),
    listChatFlags(ids).catch((e) => {
      console.error("listChatFlags failed:", e);
      return new Map<string, PublicChatFlags>();
    }),
    loadProfileChecks(ids),
    listEffectiveProfileServices(ids).catch((e) => {
      console.error("listEffectiveProfileServices failed:", e);
      return new Map<string, EffectiveProfileService[]>();
    }),
  ]);
  return profiles.map((p) => {
    const row = mapProfile(
      p,
      photos,
      uploadUrl,
      trust.get(p.id),
      flags.get(p.id),
      checks.get(p.id),
      services.get(p.id),
    );
    // Most profiles keep the agency's default formats: the same five objects
    // repeated on every profile were a third of the catalogue payload that
    // every page carries. Only a profile's own changes travel with it; the
    // profile page reads the shared defaults (serviceCatalogQuery) otherwise.
    if (row.includedServices?.every((service) => service.source === "default"))
      delete row.includedServices;
    return row;
  });
}

/**
 * Published public profiles for sitemap.xml with their real last-change time
 * (closed-catalogue profiles are excluded by listProfiles). Empty without a DB:
 * demo placeholders are never listed.
 */
export const fetchSitemapProfiles = createServerFn({ method: "GET" }).handler(
  async (): Promise<
    Array<{ id: string; citySlug: string; citySlugs: string[]; lastmod: string | null }>
  > => {
    if (!dbAvailable()) return [];
    const profiles = await listProfiles({ onlyPublished: true });
    return profiles.map((p) => {
      const t = p.updated_at ? new Date(p.updated_at) : null;
      return {
        id: p.id,
        citySlug: p.city_slug,
        // Every city the profile works in (a city page lists them all).
        citySlugs: p.locations?.length ? p.locations.map((l) => l.city_slug) : [p.city_slug],
        lastmod: t && !Number.isNaN(t.getTime()) ? t.toISOString() : null,
      };
    });
  },
);

export type PublicSettings = {
  telegram: string;
  whatsapp: string;
  email: string;
  phone: string;
  hours: string;
  /** Public link to the agency's Telegram channel, "" when not set. */
  channel: string;
};

/** Public contact settings (owner-editable via admin). Empty when unset. */
export const fetchSettings = createServerFn({ method: "GET" }).handler(
  async (): Promise<PublicSettings> => {
    const empty: PublicSettings = {
      telegram: "",
      whatsapp: "",
      email: "",
      phone: "",
      hours: "",
      channel: "",
    };
    if (!dbAvailable()) return empty;
    try {
      const s = await getSettings();
      return {
        telegram: s.telegram ?? "",
        whatsapp: s.whatsapp ?? "",
        email: s.email ?? "",
        phone: s.phone ?? "",
        hours: s.hours ?? "",
        channel: channelUrl(s.info_channel) ?? "",
      };
    } catch (e) {
      console.error("fetchSettings failed:", e);
      return empty;
    }
  },
);

/** Owner-edited brand and interface texts (overrides of the code defaults). */
export const fetchSiteContent = createServerFn({ method: "GET" }).handler(
  async (): Promise<SiteContent> => {
    if (!dbAvailable()) return DEFAULT_CONTENT;
    try {
      return contentFromSettings(await getSettings());
    } catch (e) {
      console.error("fetchSiteContent failed:", e);
      return DEFAULT_CONTENT;
    }
  },
);

/** Public bot username (without "@") for share links, or null while unknown. */
export const fetchBotUsername = createServerFn({ method: "GET" }).handler(
  async (): Promise<string | null> => getBotStatus().username,
);
