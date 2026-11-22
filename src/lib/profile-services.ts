import { isExplicit } from "@/lib/explicit-terms";
export type ServiceLocale = "ru" | "en" | "ar";

export type LocalizedServiceCopy = Record<ServiceLocale, string>;

/** A neutral, non-explicit format offered during separately agreed companion time. */
export type ProfileServiceDefinition = {
  slug: string;
  title: LocalizedServiceCopy;
  description: LocalizedServiceCopy;
  includedWithTime: boolean;
  enabled: boolean;
  sortOrder: number;
};

export type ProfileServiceOverride = {
  slug: string;
  mode: "include" | "exclude";
  title?: Partial<LocalizedServiceCopy>;
  description?: Partial<LocalizedServiceCopy>;
};

export type EffectiveProfileService = ProfileServiceDefinition & {
  source: "default" | "profile";
};

/**
 * Immutable, customer-safe copy stored with a request commitment.
 *
 * This deliberately excludes `source` and `enabled`: those are catalogue
 * implementation details and must not change the meaning of an already
 * confirmed request when the global profile settings are edited later.
 */
export type ServiceContractItem = Pick<
  ProfileServiceDefinition,
  "slug" | "title" | "description" | "includedWithTime"
>;

export function toServiceContractItem(service: EffectiveProfileService): ServiceContractItem {
  return {
    slug: service.slug,
    title: { ...service.title },
    description: { ...service.description },
    includedWithTime: service.includedWithTime,
  };
}

const SERVICE_LOCALES = ["ru", "en", "ar"] as const;

/** Stable ordering is part of the customer-facing preview and contract. */
export function compareProfileServices(
  left: Pick<ProfileServiceDefinition, "slug" | "sortOrder">,
  right: Pick<ProfileServiceDefinition, "slug" | "sortOrder">,
): number {
  return left.sortOrder - right.sortOrder || left.slug.localeCompare(right.slug);
}

const copy = (ru: string, en: string, ar: string): LocalizedServiceCopy => ({ ru, en, ar });

/** Safe defaults applied automatically to every new profile. */
export const DEFAULT_PROFILE_SERVICES: readonly ProfileServiceDefinition[] = [
  {
    slug: "social-companionship",
    title: copy("Светское сопровождение", "Social companionship", "مرافقة اجتماعية"),
    description: copy(
      "Приёмы, ужины и культурные мероприятия по предварительному согласованию.",
      "Receptions, dinners and cultural events by prior agreement.",
      "استقبالات وعشاء وفعاليات ثقافية بالاتفاق المسبق.",
    ),
    includedWithTime: true,
    enabled: true,
    sortOrder: 10,
  },
  {
    slug: "business-events",
    title: copy("Деловые мероприятия", "Business events", "فعاليات الأعمال"),
    description: copy(
      "Переговоры, форумы и корпоративные события в согласованном формате.",
      "Negotiations, forums and corporate events in an agreed format.",
      "مفاوضات ومنتديات وفعاليات شركات بصيغة متفق عليها.",
    ),
    includedWithTime: true,
    enabled: true,
    sortOrder: 20,
  },
  {
    slug: "private-events",
    title: copy("Частные события", "Private events", "فعاليات خاصة"),
    description: copy(
      "Частные приёмы и мероприятия с заранее согласованными условиями.",
      "Private receptions and events with terms agreed in advance.",
      "استقبالات وفعاليات خاصة بشروط متفق عليها مسبقاً.",
    ),
    includedWithTime: true,
    enabled: true,
    sortOrder: 30,
  },
  {
    slug: "travel-by-arrangement",
    title: copy("Поездки по согласованию", "Travel by arrangement", "السفر بالاتفاق"),
    description: copy(
      "Поездки и логистика обсуждаются отдельно до подтверждения заявки.",
      "Travel and logistics are discussed separately before a request is confirmed.",
      "تتم مناقشة السفر والخدمات اللوجستية بشكل منفصل قبل تأكيد الطلب.",
    ),
    includedWithTime: true,
    enabled: true,
    sortOrder: 40,
  },
  {
    slug: "lifestyle-concierge",
    title: copy("Lifestyle-консьерж", "Lifestyle concierge", "كونسيرج أسلوب الحياة"),
    description: copy(
      "Помощь с ресторанами, трансферами и деталями мероприятия.",
      "Help with restaurants, transfers and event details.",
      "المساعدة في المطاعم والتنقلات وتفاصيل الفعاليات.",
    ),
    includedWithTime: true,
    enabled: true,
    sortOrder: 50,
  },
];

export function mergeProfileServices(
  defaults: readonly ProfileServiceDefinition[],
  overrides: readonly ProfileServiceOverride[],
): EffectiveProfileService[] {
  // `slug` is the identity of a service. Localized copy and display order are
  // presentation fields, so two services with the same title/order must not
  // collapse into one. The map also makes malformed duplicate default rows
  // deterministic without producing duplicate customer-facing items.
  const bySlug = new Map<string, ProfileServiceDefinition>();
  for (const service of defaults) if (!bySlug.has(service.slug)) bySlug.set(service.slug, service);
  const overridesBySlug = new Map(overrides.map((override) => [override.slug, override]));
  return (
    [...bySlug.values()]
      .map((service) => {
        const override = overridesBySlug.get(service.slug);
        if (!override) return { ...service, source: "default" as const };
        return {
          ...service,
          enabled: override.mode === "include",
          title: { ...service.title, ...override.title },
          description: { ...service.description, ...override.description },
          source: "profile" as const,
        };
      })
      // A stored explicit name or per-profile wording never reaches a guest.
      .filter((service) => service.enabled && !serviceIsExplicit(service))
      .sort(compareProfileServices)
  );
}

function normalizeServiceSlug(value: string) {
  return value
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 64);
}

const TRANSLIT: Record<string, string> = {
  а: "a",
  б: "b",
  в: "v",
  г: "g",
  д: "d",
  е: "e",
  ё: "e",
  ж: "zh",
  з: "z",
  и: "i",
  й: "y",
  к: "k",
  л: "l",
  м: "m",
  н: "n",
  о: "o",
  п: "p",
  р: "r",
  с: "s",
  т: "t",
  у: "u",
  ф: "f",
  х: "h",
  ц: "ts",
  ч: "ch",
  ш: "sh",
  щ: "sch",
  ъ: "",
  ы: "y",
  ь: "",
  э: "e",
  ю: "yu",
  я: "ya",
};

function transliterate(value: string): string {
  return [...value.toLowerCase()].map((ch) => TRANSLIT[ch] ?? ch).join("");
}

/**
 * "Ужин в ресторане" → "uzhin-v-restorane": the Latin id a new service needs.
 * Always matches the slug rule (a letter first, 2–64 chars) and never repeats
 * one of `taken`.
 */
export function serviceSlugFromTitle(title: string, taken: Iterable<string>): string {
  const used = new Set(taken);
  let base = normalizeServiceSlug(transliterate(title)).slice(0, 56);
  if (!/^[a-z]/.test(base)) base = `s-${base}`.replace(/-+$/, "");
  if (base.length < 2) base = "service";
  let slug = base;
  for (let n = 2; used.has(slug); n++) slug = `${base}-${n}`;
  return slug;
}

/** Validate a complete catalog and reject duplicate service identities. */
export function validateServiceCatalog(services: readonly ProfileServiceDefinition[]): void {
  if (!services.length) throw new Error("Каталог услуг не может быть пустым");
  const seen = new Set<string>();
  for (const service of services) {
    if (seen.has(service.slug))
      throw new Error(`Повторяется идентификатор услуги: ${service.slug}`);
    seen.add(service.slug);
    validateServiceDefinition(service);
  }
}

export function validateServiceDefinition(service: ProfileServiceDefinition): void {
  if (!/^[a-z][a-z0-9-]{1,63}$/.test(service.slug)) throw new Error("invalid service slug");
  if (
    !Number.isInteger(service.sortOrder) ||
    service.sortOrder < 0 ||
    service.sortOrder > 100_000
  ) {
    throw new Error("invalid service sort order");
  }
  for (const locale of SERVICE_LOCALES) {
    if (!service.title[locale].trim() || service.title[locale].length > 140) {
      throw new Error(`invalid ${locale} service title`);
    }
    if (service.description[locale].length > 500)
      throw new Error(`invalid ${locale} service description`);
  }
  if (serviceIsExplicit(service))
    throw new Error("Откровенные формулировки в услугах недопустимы: только нейтральные форматы");
}

/** True when any language of a service's name or description is explicit. */
export function serviceIsExplicit(service: {
  title: Partial<Record<string, string>>;
  description: Partial<Record<string, string>>;
}): boolean {
  return [...Object.values(service.title), ...Object.values(service.description)].some((text) =>
    isExplicit(text),
  );
}
