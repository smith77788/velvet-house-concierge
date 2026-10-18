import type { ProfileRow } from "./profiles";
import { profileMatchesCity } from "./profile-locations";

export type SmartAvailabilityLeg = {
  city: string;
  date: string;
};

export type SmartAvailabilityLegResult = SmartAvailabilityLeg & {
  direct: number;
  travel: number;
  busy: number;
  total: number;
  calendarKnown: boolean;
};

export type SmartAvailabilityGraph = {
  version: 1;
  legs: SmartAvailabilityLegResult[];
  hasRoute: boolean;
};

/**
 * Deterministic catalogue signal for a route. It deliberately does not claim
 * that a profile is confirmed: only the manager can confirm a booking.
 * `busyByLeg` is optional so the graph remains useful when the calendar is
 * unavailable and can fail open to the catalogue signal.
 */
export function buildSmartAvailabilityGraph(
  profiles: readonly ProfileRow[],
  legs: readonly SmartAvailabilityLeg[],
  busyByLeg: ReadonlyMap<string, ReadonlySet<string>> = new Map(),
): SmartAvailabilityGraph {
  const eligible = profiles.filter(
    (profile) => profile.status !== "draft" && profile.availability !== "unavailable",
  );
  const normalized = legs
    .map((leg) => ({ city: leg.city.trim().toLowerCase(), date: leg.date.trim() }))
    .filter((leg) => leg.city.length > 0 && leg.date.length > 0);
  const result = normalized.map((leg) => {
    const busy = busyByLeg.get(`${leg.city}:${leg.date}`);
    const free = (profile: ProfileRow) => !busy || !busy.has(profile.id);
    const direct = eligible.filter(
      (profile) => profileMatchesCity(profile, leg.city) && free(profile),
    );
    const travel = eligible.filter(
      (profile) =>
        !profileMatchesCity(profile, leg.city) && profile.travelAvailable && free(profile),
    );
    return {
      ...leg,
      direct: direct.length,
      travel: travel.length,
      busy: busy ? eligible.filter((profile) => busy.has(profile.id)).length : 0,
      total: direct.length + travel.length,
      calendarKnown: busy !== undefined,
    };
  });
  return { version: 1, legs: result, hasRoute: result.length > 0 };
}
