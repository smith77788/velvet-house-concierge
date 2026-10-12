import { getCity, type Availability } from "@/lib/cities";

/**
 * Versioned, storage-agnostic contract for city-specific availability.
 * `from` and `to` are inclusive ISO calendar dates in the profile's local
 * city timezone. An empty `windows` list preserves the legacy profile status.
 */
export type CityAvailabilityWindow = {
  citySlug: string;
  status: Availability;
  from: string;
  to: string | null;
};

export type MultiCityAvailability = {
  version: 1;
  defaultStatus: Availability;
  travelAvailable: boolean;
  windows: CityAvailabilityWindow[];
};

export type CityAvailabilityWindowInput = {
  citySlug: string;
  status: Availability;
  from: string;
  to?: string | null;
};

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
const STATUS: readonly Availability[] = ["available", "limited", "unavailable"];

function isDate(value: string): boolean {
  if (!ISO_DATE.test(value)) return false;
  const timestamp = Date.parse(`${value}T00:00:00Z`);
  if (!Number.isFinite(timestamp)) return false;
  const date = new Date(timestamp);
  return date.toISOString().slice(0, 10) === value;
}

function normalizeWindow(input: unknown): CityAvailabilityWindow | null {
  if (!input || typeof input !== "object" || Array.isArray(input)) return null;
  const candidate = input as Partial<CityAvailabilityWindowInput>;
  if (
    typeof candidate.citySlug !== "string" ||
    typeof candidate.from !== "string" ||
    typeof candidate.status !== "string"
  )
    return null;
  if (candidate.to !== undefined && candidate.to !== null && typeof candidate.to !== "string")
    return null;
  const citySlug = candidate.citySlug.trim().toLowerCase();
  const from = candidate.from.trim();
  const to = typeof candidate.to === "string" ? candidate.to.trim() || null : null;
  if (!getCity(citySlug) || !STATUS.includes(candidate.status as Availability) || !isDate(from))
    return null;
  if (to && (!isDate(to) || to < from)) return null;
  return { citySlug, status: candidate.status as Availability, from, to };
}

/**
 * Normalize the optional city schedule at an application boundary.
 * Invalid windows are discarded, duplicate windows collapse, and ordering is
 * deterministic so the contract can be safely cached or hashed.
 */
export function normalizeMultiCityAvailability(input: {
  defaultStatus: Availability;
  travelAvailable: boolean;
  windows?: CityAvailabilityWindowInput[] | null;
}): MultiCityAvailability {
  const unique = new Map<string, CityAvailabilityWindow>();
  const candidates = Array.isArray(input.windows) ? input.windows : [];
  for (const candidate of candidates) {
    const window = normalizeWindow(candidate);
    if (!window) continue;
    unique.set(`${window.citySlug}:${window.from}:${window.to ?? "open"}`, window);
  }
  const windows = [...unique.values()].sort(
    (a, b) =>
      a.citySlug.localeCompare(b.citySlug) ||
      a.from.localeCompare(b.from) ||
      (a.to ?? "9999-12-31").localeCompare(b.to ?? "9999-12-31"),
  );
  return {
    version: 1,
    defaultStatus: STATUS.includes(input.defaultStatus) ? input.defaultStatus : "unavailable",
    travelAvailable: input.travelAvailable === true,
    windows,
  };
}

/** Resolve a city's status on an inclusive local calendar date. */
export function availabilityForCityOnDate(
  contract: MultiCityAvailability,
  citySlug: string,
  date: string,
): Availability {
  const normalizedCity = citySlug.trim().toLowerCase();
  if (!getCity(normalizedCity) || !isDate(date)) return "unavailable";
  const matches = contract.windows
    .filter(
      (window) =>
        window.citySlug === normalizedCity &&
        window.from <= date &&
        (window.to === null || date <= window.to),
    )
    .sort((a, b) => b.from.localeCompare(a.from));
  return matches[0]?.status ?? contract.defaultStatus;
}
