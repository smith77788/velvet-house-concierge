import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireOwner, requirePerm } from "@/server/telegram-auth";
import { dbAvailable } from "@/server/db";
import { deletePhotoFile, savePhotoDetailed } from "@/server/uploads";
import {
  loadGeography,
  liveProfilesPerCity,
  profilesPerCity,
  saveGeography,
} from "@/server/geography";
import {
  CITIES,
  COUNTRIES,
  DEFAULT_CITY_IMAGE,
  getCity,
  isBuiltinCity,
  isBuiltinCountry,
  type GeographyExtra,
} from "./cities";
import {
  cityCoverSchema,
  cityFromDraft,
  citySchema,
  countryCode,
  transliterate,
} from "./geography";
import { adminAuthInput } from "./admin-auth.schemas";

/** The owner's countries and cities, for every page (root loader). */
export const fetchGeography = createServerFn({ method: "GET" }).handler(
  async (): Promise<GeographyExtra | null> => {
    try {
      return await loadGeography();
    } catch (e) {
      // Keep what is already loaded; never fail a page over this.
      console.error("[geo] load failed:", e);
      return null;
    }
  },
);

export type AdminGeography = {
  extra: GeographyExtra;
  /** Profiles per city slug. */
  counts: Record<string, number>;
  /** Published, open-catalogue profiles per city slug. */
  live: Record<string, number>;
};

export const adminGetGeography = createServerFn({ method: "POST" })
  .validator((d: unknown) => adminAuthInput.parse(d))
  .handler(async ({ data }): Promise<AdminGeography> => {
    requirePerm(data.initData, "profiles");
    const [extra, counts, live] = await Promise.all([
      loadGeography(),
      profilesPerCity(),
      liveProfilesPerCity(),
    ]);
    return { extra, counts, live };
  });

const TEXT = z.string().trim().max(80).optional();
const LONG = z.string().trim().max(600).optional();

export const adminSaveCityInput = adminAuthInput.extend({
  /** Slug of the city being edited; absent when adding. */
  editSlug: z.string().max(48).optional(),
  city: z.object({
    ru: z.string().trim().min(1, "Укажите название города").max(80),
    en: TEXT,
    ruIn: TEXT,
    timezone: z.string().trim().max(16).optional(),
    introRu: LONG,
    introEn: LONG,
    country: z.string().trim().max(4).optional(),
  }),
  /** Create this country together with the city. */
  newCountry: z
    .object({ ru: z.string().trim().min(1, "Укажите страну").max(80), en: TEXT })
    .optional(),
});

function requireDb() {
  if (!dbAvailable()) throw new Error("NO_DB");
}

export const adminSaveCity = createServerFn({ method: "POST" })
  .validator((d: unknown) => adminSaveCityInput.parse(d))
  .handler(async ({ data }): Promise<{ slug: string; country: string }> => {
    requirePerm(data.initData, "profiles");
    requireDb();
    const extra = await loadGeography();
    const countries = [...extra.countries];
    let country = data.city.country ?? "";

    if (data.newCountry) {
      const ru = data.newCountry.ru;
      const existing = Object.entries(COUNTRIES).find(
        ([, c]) => c.ru.toLowerCase() === ru.toLowerCase(),
      );
      if (existing) country = existing[0];
      else {
        const en = data.newCountry.en || transliterate(ru);
        country = countryCode(en, Object.keys(COUNTRIES));
        countries.push({ code: country, ru, en, ar: en });
      }
    }
    if (!country || !(country in COUNTRIES || countries.some((c) => c.code === country)))
      throw new Error("Выберите страну");

    const cities = [...extra.cities];
    if (data.editSlug) {
      if (isBuiltinCity(data.editSlug))
        throw new Error("Встроенные города меняются только в коде сайта");
      const i = cities.findIndex((c) => c.slug === data.editSlug);
      if (i < 0) throw new Error("Город не найден — обновите страницу");
      // The address stays: profiles and shared links point to it.
      cities[i] = citySchema.parse(cityFromDraft({ ...data.city, country, slug: data.editSlug }));
    } else {
      const name = data.city.ru.toLowerCase();
      const same = CITIES.find((c) => c.ru.toLowerCase() === name);
      if (same) throw new Error(`Город «${same.ru}» уже есть`);
      let city = cityFromDraft({ ...data.city, country });
      if (!city.slug) city = { ...city, slug: `city-${Date.now().toString(36)}` };
      // Two cities with one Latin name (Paris, France / Paris, Texas): keep both.
      let slug = city.slug;
      for (
        let n = 2;
        CITIES.some((c) => c.slug === slug) || cities.some((c) => c.slug === slug);
        n++
      )
        slug = `${city.slug}-${n}`;
      cities.push(citySchema.parse({ ...city, slug }));
    }
    await saveGeography({ ...extra, countries, cities });
    return { slug: data.editSlug ?? cities[cities.length - 1].slug, country };
  });

export const adminDeleteCity = createServerFn({ method: "POST" })
  .validator((d: unknown) => adminAuthInput.extend({ slug: z.string().max(48) }).parse(d))
  .handler(async ({ data }) => {
    requireOwner(data.initData);
    requireDb();
    if (isBuiltinCity(data.slug)) throw new Error("Встроенный город нельзя удалить");
    const counts = await profilesPerCity();
    const n = counts[data.slug] ?? 0;
    if (n > 0) throw new Error(`В городе ${n} анк. — сначала перенесите их в другой город`);
    const extra = await loadGeography();
    const { [data.slug]: oldCover, ...covers } = extra.covers ?? {};
    await saveGeography({
      ...extra,
      cities: extra.cities.filter((c) => c.slug !== data.slug),
      covers,
    });
    await dropStoredCover(oldCover);
    return { ok: true };
  });

export const adminRenameCountry = createServerFn({ method: "POST" })
  .validator((d: unknown) =>
    adminAuthInput
      .extend({ code: z.string().max(4), ru: z.string().trim().min(1).max(80), en: TEXT })
      .parse(d),
  )
  .handler(async ({ data }) => {
    requirePerm(data.initData, "profiles");
    requireDb();
    if (isBuiltinCountry(data.code)) throw new Error("Встроенную страну нельзя переименовать");
    const extra = await loadGeography();
    const en = data.en || transliterate(data.ru);
    await saveGeography({
      ...extra,
      countries: extra.countries.map((c) =>
        c.code === data.code ? { ...c, ru: data.ru, en, ar: en } : c,
      ),
    });
    return { ok: true };
  });

export const adminDeleteCountry = createServerFn({ method: "POST" })
  .validator((d: unknown) => adminAuthInput.extend({ code: z.string().max(4) }).parse(d))
  .handler(async ({ data }) => {
    requireOwner(data.initData);
    requireDb();
    if (isBuiltinCountry(data.code)) throw new Error("Встроенную страну нельзя удалить");
    const extra = await loadGeography();
    if (extra.cities.some((c) => c.country === data.code))
      throw new Error("Сначала удалите или перенесите города этой страны");
    await saveGeography({
      ...extra,
      countries: extra.countries.filter((c) => c.code !== data.code),
    });
    return { ok: true };
  });

/** Remove a replaced cover photo from storage (only our own uploads). */
async function dropStoredCover(url: string | undefined): Promise<void> {
  if (!url?.startsWith("/uploads/")) return;
  await deletePhotoFile(url.slice("/uploads/".length)).catch(() => {});
}

export const adminSetCityCoverInput = adminAuthInput.extend({
  slug: z.string().max(48),
  /**
   * The new photo as a data URL (same formats and cap as a profile photo).
   * Absent together with `url`: back to the built-in illustration.
   */
  dataUrl: z
    .string()
    .max(28_000_000)
    .regex(
      /^data:image\/(?:jpeg|png|webp);base64,[A-Za-z0-9+/]+=*$/,
      "Загрузите фото в формате JPG, PNG или WebP",
    )
    .optional(),
  /** Or a link to a photo elsewhere (https). */
  url: cityCoverSchema.optional(),
});

/**
 * Set or reset the cover of a city card. Any city, built-in ones too: the
 * owner's photo replaces the built-in illustration until it is reset.
 */
export const adminSetCityCover = createServerFn({ method: "POST" })
  .validator((d: unknown) => adminSetCityCoverInput.parse(d))
  .handler(async ({ data }): Promise<{ image: string }> => {
    requirePerm(data.initData, "profiles");
    requireDb();
    if (!CITIES.some((c) => c.slug === data.slug))
      throw new Error("Город не найден — обновите страницу");
    let next: string | undefined = data.url;
    if (data.dataUrl) {
      const mime = data.dataUrl.slice(5, data.dataUrl.indexOf(";"));
      const buffer = Buffer.from(data.dataUrl.slice(data.dataUrl.indexOf(",") + 1), "base64");
      // Re-encoded and stripped of EXIF/GPS like every other uploaded photo.
      const saved = await savePhotoDetailed(buffer, mime);
      if (!saved.ok) throw new Error(`Файл не принят как фото (${saved.reason})`);
      next = `/uploads/${saved.name}`;
    }
    const extra = await loadGeography();
    const { [data.slug]: old, ...rest } = extra.covers ?? {};
    try {
      await saveGeography({ ...extra, covers: next ? { ...rest, [data.slug]: next } : rest });
    } catch (e) {
      if (data.dataUrl) await dropStoredCover(next);
      throw e;
    }
    if (old && old !== next) await dropStoredCover(old);
    return { image: getCity(data.slug)?.image ?? DEFAULT_CITY_IMAGE };
  });
