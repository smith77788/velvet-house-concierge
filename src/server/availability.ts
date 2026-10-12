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

function normalizeWindow(input: CityAvailabilityWindowInput): CityAvailabilityWindow | null {
  const citySlug = input.citySlug.trim().toLowerCase();
  const from = input.from.trim();
  const to = input.to?.trim() || null;
  if (!getCity(citySlug) || !STATUS.includes(input.status) || !isDate(from)) return null;
  if (to && (!isDate(to) || to < from)) return null;
  return { citySlug, status: input.status, from, to };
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
  for (const candidate of input.windows ?? []) {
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
