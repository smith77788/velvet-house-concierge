import type { Sql, TransactionSql } from "postgres";
import { dbAvailable, ensureSchema, sql } from "./db";
import {
  DEFAULT_PROFILE_SERVICES,
  compareProfileServices,
  mergeProfileServices,
  serviceSlugFromTitle,
  toServiceContractItem,
  validateServiceCatalog,
  validateServiceDefinition,
  type EffectiveProfileService,
  type LocalizedServiceCopy,
  type ProfileServiceDefinition,
  type ProfileServiceOverride,
  type ServiceContractItem,
} from "@/lib/profile-services";

// Keep the server boundary stable for Request Room. The contract projection is
// pure and intentionally shared with the public catalog implementation.
export { toServiceContractItem };
export type { ServiceContractItem };

export type ServiceOverrideCommand = {
  profileIds: readonly string[];
  changes: readonly {
    slug: string;
    mode: "include" | "exclude" | "default";
    title?: Partial<LocalizedServiceCopy>;
    description?: Partial<LocalizedServiceCopy>;
  }[];
};

const PROFILE_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
let schemaPromise: Promise<void> | null = null;

function cleanCopy(value: unknown, max: number): Partial<LocalizedServiceCopy> | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) return undefined;
  const out: Partial<LocalizedServiceCopy> = {};
  for (const locale of ["ru", "en", "ar"] as const) {
    const text = (value as Record<string, unknown>)[locale];
    if (typeof text === "string" && text.trim().length <= max) out[locale] = text.trim();
  }
  return Object.keys(out).length ? out : undefined;
}

function completeCopy(
  value: Partial<LocalizedServiceCopy> | undefined,
  fallback: LocalizedServiceCopy | undefined,
  max: number,
): LocalizedServiceCopy {
  const firstUsable = [value?.ru, value?.en, value?.ar].find(
    (text) => typeof text === "string" && text.trim().length > 0 && text.length <= max,
  );
  const copyFor = (locale: keyof LocalizedServiceCopy): string => {
    const candidate = value?.[locale]?.trim();
    if (candidate && candidate.length <= max) return candidate;
    const defaultText = fallback?.[locale]?.trim();
    if (defaultText && defaultText.length <= max) return defaultText;
    return firstUsable?.trim() ?? "";
  };
  return { ru: copyFor("ru"), en: copyFor("en"), ar: copyFor("ar") };
}

function mapDefinition(row: Record<string, unknown>): ProfileServiceDefinition {
  const fallback = DEFAULT_PROFILE_SERVICES.find((service) => service.slug === String(row.slug));
  const title = completeCopy(cleanCopy(row.title, 140), fallback?.title, 140);
  const description = completeCopy(cleanCopy(row.description, 500), fallback?.description, 500);
  const definition: ProfileServiceDefinition = {
    slug: String(row.slug),
    title: {
      ru: title.ru ?? "",
      en: title.en ?? "",
      ar: title.ar ?? "",
    },
    description: {
      ru: description.ru ?? "",
      en: description.en ?? "",
      ar: description.ar ?? "",
    },
    includedWithTime: Boolean(row.included_with_time),
    enabled: Boolean(row.enabled),
    sortOrder: Number(row.sort_order),
  };
  validateServiceDefinition(definition);
  return definition;
}

function tryMapDefinition(row: Record<string, unknown>): ProfileServiceDefinition | null {
  try {
    return mapDefinition(row);
  } catch (error) {
    console.error("[profile-services] skipped invalid catalog row", {
      slug: String(row.slug ?? ""),
      reason: error instanceof Error ? error.message : "invalid definition",
    });
    return null;
  }
}

function mapOverride(row: Record<string, unknown>): ProfileServiceOverride {
  return {
    slug: String(row.service_slug),
    mode: row.mode === "exclude" ? "exclude" : "include",
    title: cleanCopy(row.title, 140),
    description: cleanCopy(row.description, 500),
  };
}

export async function ensureProfileServicesSchema(): Promise<void> {
  if (!schemaPromise) {
    schemaPromise = (async () => {
      await ensureSchema();
      const database = sql();
      await database`
        CREATE TABLE IF NOT EXISTS profile_service_catalog (
          slug TEXT PRIMARY KEY,
          title JSONB NOT NULL,
          description JSONB NOT NULL,
          included_with_time BOOLEAN NOT NULL DEFAULT TRUE,
          enabled BOOLEAN NOT NULL DEFAULT TRUE,
          sort_order INTEGER NOT NULL DEFAULT 0,
          created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
          updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
        )
      `;
      await database`
        CREATE TABLE IF NOT EXISTS profile_service_overrides (
          profile_id UUID NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
          service_slug TEXT NOT NULL REFERENCES profile_service_catalog(slug) ON DELETE CASCADE,
          mode TEXT NOT NULL CHECK (mode IN ('include', 'exclude')),
          title JSONB,
          description JSONB,
          updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
          PRIMARY KEY (profile_id, service_slug)
        )
      `;
      // Copy written with JSON.stringify landed as a JSON string and was read
      // as "no copy", so the defaults replaced the agency's own wording.
      for (const table of ["profile_service_catalog", "profile_service_overrides"]) {
        await database.unsafe(
          `UPDATE ${table}
           SET title = CASE WHEN jsonb_typeof(title) = 'string' THEN (title #>> '{}')::jsonb ELSE title END,
               description = CASE WHEN jsonb_typeof(description) = 'string' THEN (description #>> '{}')::jsonb ELSE description END
           WHERE jsonb_typeof(title) = 'string' OR jsonb_typeof(description) = 'string'`,
        );
      }
      for (const service of DEFAULT_PROFILE_SERVICES) {
        await database`
          INSERT INTO profile_service_catalog ${sql()({
            slug: service.slug,
            title: sql().json(service.title as never),
            description: sql().json(service.description as never),
            included_with_time: service.includedWithTime,
            enabled: service.enabled,
            sort_order: service.sortOrder,
          })}
          ON CONFLICT (slug) DO NOTHING
        `;
      }
    })().catch((error) => {
      schemaPromise = null;
      throw error;
    });
  }
  await schemaPromise;
}

export async function listProfileServiceCatalog(): Promise<ProfileServiceDefinition[]> {
  if (!dbAvailable()) return DEFAULT_PROFILE_SERVICES.map((service) => ({ ...service }));
  await ensureProfileServicesSchema();
  const database = sql();
  const rows = await database<Record<string, unknown>[]>`
    SELECT slug, title, description, included_with_time, enabled, sort_order
    FROM profile_service_catalog ORDER BY sort_order ASC, slug ASC
  `;
  return rows
    .map(tryMapDefinition)
    .filter((service): service is ProfileServiceDefinition => service !== null);
}

type ServiceDatabase = Sql | TransactionSql;

/** Read the effective catalogue on the caller's connection. */
export async function listEffectiveProfileServicesWithDatabase(
  database: ServiceDatabase,
  profileIds: readonly string[],
): Promise<Map<string, EffectiveProfileService[]>> {
  const validIds = [...new Set(profileIds.filter((id) => PROFILE_ID.test(id)))];
  const catalogRows = await database<Record<string, unknown>[]>`
    SELECT slug, title, description, included_with_time, enabled, sort_order
    FROM profile_service_catalog ORDER BY sort_order ASC, slug ASC
  `;
  const parsedCatalog = catalogRows
    .map(tryMapDefinition)
    .filter((service): service is ProfileServiceDefinition => service !== null);
  const defaults = parsedCatalog.length
    ? parsedCatalog
    : DEFAULT_PROFILE_SERVICES.map((service) => ({ ...service }));
  const result = new Map(validIds.map((id) => [id, mergeProfileServices(defaults, [])]));
  if (validIds.length === 0) return result;
  const rows = await database<Record<string, unknown>[]>`
    SELECT profile_id::text, service_slug, mode, title, description
    FROM profile_service_overrides WHERE profile_id IN ${database(validIds)}
  `;
  const grouped = new Map<string, ProfileServiceOverride[]>();
  for (const row of rows) {
    const profileId = String(row.profile_id);
    const items = grouped.get(profileId) ?? [];
    items.push(mapOverride(row));
    grouped.set(profileId, items);
  }
  for (const [profileId, overrides] of grouped)
    result.set(profileId, mergeProfileServices(defaults, overrides));
  return result;
}

export async function listEffectiveProfileServices(
  profileIds: readonly string[],
): Promise<Map<string, EffectiveProfileService[]>> {
  const validIds = [...new Set(profileIds.filter((id) => PROFILE_ID.test(id)))];
  if (!dbAvailable() || validIds.length === 0) {
    const defaults = await listProfileServiceCatalog();
    return new Map(validIds.map((id) => [id, mergeProfileServices(defaults, [])]));
  }
  await ensureProfileServicesSchema();
  return listEffectiveProfileServicesWithDatabase(sql(), validIds);
}

export async function saveProfileServiceCatalog(
  services: readonly ProfileServiceDefinition[],
): Promise<ProfileServiceDefinition[]> {
  validateServiceCatalog(services);
  if (!dbAvailable()) return [...services].sort(compareProfileServices);
  await ensureProfileServicesSchema();
  const database = sql();
  await database.begin(async (tx) => {
    for (const service of services) {
      await tx`
        INSERT INTO profile_service_catalog ${sql()({
          slug: service.slug,
          title: sql().json(service.title as never),
          description: sql().json(service.description as never),
          included_with_time: service.includedWithTime,
          enabled: service.enabled,
          sort_order: service.sortOrder,
          updated_at: new Date(),
        })}
        ON CONFLICT (slug) DO UPDATE SET
          title = EXCLUDED.title,
          description = EXCLUDED.description,
          included_with_time = EXCLUDED.included_with_time,
          enabled = EXCLUDED.enabled,
          sort_order = EXCLUDED.sort_order,
          updated_at = now()
      `;
    }
  });
  return listProfileServiceCatalog();
}

export async function applyProfileServiceOverrides(command: ServiceOverrideCommand): Promise<void> {
  const profileIds = [...new Set(command.profileIds.filter((id) => PROFILE_ID.test(id)))];
  if (!profileIds.length) throw new Error("Не выбраны корректные анкеты");
  if (!command.changes.length) throw new Error("Не выбраны изменения услуг");
  const seenChanges = new Set<string>();
  for (const change of command.changes) {
    if (seenChanges.has(change.slug))
      throw new Error(`Услуга указана повторно в одной операции: ${change.slug}`);
    seenChanges.add(change.slug);
  }
  const catalog = await listProfileServiceCatalog();
  const allowed = new Set(catalog.map((service) => service.slug));
  const unknown = command.changes.find((change) => !allowed.has(change.slug));
  if (unknown) throw new Error(`Услуга не найдена в общем каталоге: ${unknown.slug}`);
  if (!dbAvailable()) return;
  await ensureProfileServicesSchema();
  const database = sql();
  await database.begin(async (tx) => {
    const existingProfiles = await tx<{ id: string }[]>`
      SELECT id::text FROM profiles WHERE id IN ${tx(profileIds)}
    `;
    if (existingProfiles.length !== profileIds.length) {
      throw new Error(
        `Некоторые выбранные анкеты больше не существуют (${profileIds.length - existingProfiles.length})`,
      );
    }
    for (const profileId of profileIds) {
      for (const change of command.changes) {
        if (change.mode === "default") {
          await tx`
            DELETE FROM profile_service_overrides
            WHERE profile_id = ${profileId} AND service_slug = ${change.slug}
          `;
          continue;
        }
        await tx`
          INSERT INTO profile_service_overrides ${sql()({
            profile_id: profileId,
            service_slug: change.slug,
            mode: change.mode,
            title: change.title ? sql().json(change.title as never) : null,
            description: change.description ? sql().json(change.description as never) : null,
            updated_at: new Date(),
          })}
          ON CONFLICT (profile_id, service_slug) DO UPDATE SET
            mode = EXCLUDED.mode,
            title = EXCLUDED.title,
            description = EXCLUDED.description,
            updated_at = now()
        `;
      }
    }
  });
}

export type AddProfileServiceCommand = {
  title: string;
  description?: string;
  includedWithTime?: boolean;
  /** On for every model by default; otherwise only for `profileId`. */
  forAll: boolean;
  profileId?: string | null;
};

/**
 * Add one service of the agency's own to the shared list, saved at once.
 *
 * Used from the profile editor (app and bot): a service added "for this
 * model" lands in the list switched off for everyone else, so it shows as a
 * chip in every profile, and is switched on for that profile only.
 */
export async function addCustomProfileService(
  command: AddProfileServiceCommand,
): Promise<ProfileServiceDefinition> {
  const title = command.title.replace(/\s+/g, " ").trim();
  const description = (command.description ?? "").trim();
  if (!title) throw new Error("Напишите название услуги");
  if (title.length > 140) throw new Error("Название услуги длиннее 140 символов");
  if (description.length > 500) throw new Error("Описание услуги длиннее 500 символов");
  if (command.profileId && !PROFILE_ID.test(command.profileId))
    throw new Error("Анкета не найдена");
  if (!dbAvailable()) throw new Error("База данных не подключена: услугу некуда сохранить");
  await ensureProfileServicesSchema();
  const catalog = await listProfileServiceCatalog();
  const same = catalog.find(
    (service) => service.title.ru.trim().toLocaleLowerCase() === title.toLocaleLowerCase(),
  );
  if (same) throw new Error(`Услуга «${same.title.ru}» уже есть в списке`);
  const service: ProfileServiceDefinition = {
    slug: serviceSlugFromTitle(
      title,
      catalog.map((item) => item.slug),
    ),
    // Guests reading in English or Arabic see the Russian name until a
    // translation is added in «Услуги».
    title: { ru: title, en: title, ar: title },
    description: { ru: description, en: "", ar: "" },
    includedWithTime: command.includedWithTime ?? true,
    enabled: command.forAll,
    sortOrder: Math.min(100_000, Math.max(0, ...catalog.map((item) => item.sortOrder)) + 10),
  };
  validateServiceDefinition(service);
  const database = sql();
  await database.begin(async (tx) => {
    await tx`
      INSERT INTO profile_service_catalog ${sql()({
        slug: service.slug,
        title: sql().json(service.title as never),
        description: sql().json(service.description as never),
        included_with_time: service.includedWithTime,
        enabled: service.enabled,
        sort_order: service.sortOrder,
      })}
    `;
    if (command.profileId && !command.forAll) {
      const found = await tx<{ id: string }[]>`
        SELECT id::text FROM profiles WHERE id = ${command.profileId}
      `;
      if (!found.length) throw new Error("Анкета больше не существует");
      await tx`
        INSERT INTO profile_service_overrides ${sql()({
          profile_id: command.profileId,
          service_slug: service.slug,
          mode: "include",
          title: null,
          description: null,
          updated_at: new Date(),
        })}
        ON CONFLICT (profile_id, service_slug) DO UPDATE SET mode = 'include', updated_at = now()
      `;
    }
  });
  return service;
}

/**
 * Switch one service on or off for one profile. A choice equal to the shared
 * default stores no rule, so later edits of the shared list still reach it.
 */
export async function toggleProfileService(profileId: string, slug: string): Promise<boolean> {
  const catalog = await listProfileServiceCatalog();
  const service = catalog.find((item) => item.slug === slug);
  if (!service) throw new Error("Услуга не найдена в общем списке");
  const effective = await listEffectiveProfileServices([profileId]);
  const on = (effective.get(profileId) ?? []).some((item) => item.slug === slug);
  const want = !on;
  const mode = want === service.enabled ? "default" : want ? "include" : "exclude";
  await applyProfileServiceOverrides({ profileIds: [profileId], changes: [{ slug, mode }] });
  return want;
}
