import { getCity } from "@/lib/cities";

export type MultiCityPlannerLegInput = {
  citySlug: string;
  startAt: string;
  endAt: string;
};

export type MultiCityPlannerInput = {
  legs: MultiCityPlannerLegInput[];
  /** Minimum gap between consecutive legs in different cities. */
  defaultTransferBufferMinutes?: number;
};

export type MultiCityPlannerIssueCode =
  | "empty_itinerary"
  | "unknown_city"
  | "invalid_timestamp"
  | "invalid_range"
  | "overlap"
  | "transfer_buffer"
  | "timezone_mismatch";

export type MultiCityPlannerIssue = {
  code: MultiCityPlannerIssueCode;
  legIndexes: number[];
  /** Stable copy key for the Mini App; no private location data is exposed. */
  messageKey: string;
  minutes?: number;
};

export type MultiCityPlannerLeg = {
  index: number;
  citySlug: string;
  cityName: string;
  timezone: string;
  startAt: string;
  endAt: string;
  startMs: number;
  endMs: number;
  durationMinutes: number;
};

export type MultiCityRescueAction = {
  type: "move_leg_later" | "confirm_transfer" | "choose_one_city";
  legIndex?: number;
  minimumMinutes?: number;
  messageKey: string;
};

export type MultiCityPlannerResult = {
  status: "ready" | "needs_concierge" | "conflict" | "invalid";
  availability: "not_checked";
  legs: MultiCityPlannerLeg[];
  citySlugs: string[];
  issues: MultiCityPlannerIssue[];
  rescue: {
    available: boolean;
    actions: MultiCityRescueAction[];
  };
};

const TIMESTAMP_WITH_ZONE = /(?:Z|[+-]\d{2}:?\d{2})$/i;
const DEFAULT_TRANSFER_BUFFER_MINUTES = 120;

function parseTimestamp(value: string): number | null {
  if (!TIMESTAMP_WITH_ZONE.test(value.trim())) return null;
  const timestamp = Date.parse(value);
  return Number.isFinite(timestamp) ? timestamp : null;
}

function parseCityOffsetMinutes(timezone: string): number | null {
  const match = timezone.match(/^GMT(?:([+-])(\d{1,2})(?::(\d{2}))?)?$/i);
  if (!match) return null;
  if (!match[1]) return 0;
  const minutes = Number(match[2]) * 60 + Number(match[3] ?? 0);
  return match[1] === "+" ? minutes : -minutes;
}

function parseTimestampOffsetMinutes(value: string): number | null {
  const trimmed = value.trim();
  if (trimmed.endsWith("Z") || trimmed.endsWith("z")) return 0;
  const match = trimmed.match(/([+-])(\d{2}):?(\d{2})$/);
  if (!match) return null;
  const minutes = Number(match[2]) * 60 + Number(match[3]);
  return match[1] === "+" ? minutes : -minutes;
}

function issue(
  code: MultiCityPlannerIssueCode,
  legIndexes: number[],
  minutes?: number,
): MultiCityPlannerIssue {
  return {
    code,
    legIndexes,
    messageKey: `multiCityPlanner.${code}`,
    ...(minutes === undefined ? {} : { minutes }),
  };
}

/**
 * Validate a multi-city itinerary without claiming that any profile is free.
 * Instants must include an explicit zone so Dubai and Abu Dhabi cannot drift
 * because a browser parsed a local time differently. Cross-city routes remain
 * concierge-confirmed even when their time geometry is coherent.
 */
export function planMultiCityItinerary(input: MultiCityPlannerInput): MultiCityPlannerResult {
  const rawLegs = Array.isArray(input.legs) ? input.legs : [];
  const issues: MultiCityPlannerIssue[] = [];
  const legs: MultiCityPlannerLeg[] = [];

  if (rawLegs.length === 0) issues.push(issue("empty_itinerary", []));

  for (const [index, rawLeg] of rawLegs.entries()) {
    const citySlug =
      typeof rawLeg?.citySlug === "string" ? rawLeg.citySlug.trim().toLowerCase() : "";
    const city = citySlug ? getCity(citySlug) : undefined;
    if (!city) {
      issues.push(issue("unknown_city", [index]));
      continue;
    }

    const startAt = typeof rawLeg.startAt === "string" ? rawLeg.startAt.trim() : "";
    const endAt = typeof rawLeg.endAt === "string" ? rawLeg.endAt.trim() : "";
    const startMs = parseTimestamp(startAt);
    const endMs = parseTimestamp(endAt);
    if (startMs === null || endMs === null) {
      issues.push(issue("invalid_timestamp", [index]));
      continue;
    }
    if (endMs <= startMs) {
      issues.push(issue("invalid_range", [index]));
      continue;
    }

    const cityOffset = parseCityOffsetMinutes(city.timezone);
    const startOffset = parseTimestampOffsetMinutes(startAt);
    const endOffset = parseTimestampOffsetMinutes(endAt);
    if (
      cityOffset !== null &&
      ((startOffset !== null && startOffset !== cityOffset) ||
        (endOffset !== null && endOffset !== cityOffset))
    ) {
      issues.push(issue("timezone_mismatch", [index]));
    }

    legs.push({
      index,
      citySlug,
      cityName: city.en,
      timezone: city.timezone,
      startAt,
      endAt,
      startMs,
      endMs,
      durationMinutes: Math.round((endMs - startMs) / 60_000),
    });
  }

  const chronological = [...legs].sort((a, b) => a.startMs - b.startMs || a.index - b.index);
  for (let leftIndex = 0; leftIndex < chronological.length; leftIndex += 1) {
    const left = chronological[leftIndex];
    for (let rightIndex = leftIndex + 1; rightIndex < chronological.length; rightIndex += 1) {
      const right = chronological[rightIndex];
      if (right.startMs >= left.endMs) break;
      issues.push(issue("overlap", [left.index, right.index]));
    }
  }

  const transferBuffer = Number.isFinite(input.defaultTransferBufferMinutes)
    ? Math.max(0, Math.round(input.defaultTransferBufferMinutes ?? 0))
    : DEFAULT_TRANSFER_BUFFER_MINUTES;
  const transferActions: MultiCityRescueAction[] = [];
  for (let index = 1; index < chronological.length; index += 1) {
    const previous = chronological[index - 1];
    const current = chronological[index];
    if (previous.citySlug === current.citySlug) continue;
    const gapMinutes = Math.floor((current.startMs - previous.endMs) / 60_000);
    if (gapMinutes < transferBuffer) {
      const deficit = transferBuffer - Math.max(0, gapMinutes);
      issues.push(issue("transfer_buffer", [previous.index, current.index], deficit));
      transferActions.push({
        type: "move_leg_later",
        legIndex: current.index,
        minimumMinutes: deficit,
        messageKey: "multiCityPlanner.rescueMoveLater",
      });
    }
  }

  const citySlugs = [...new Set(legs.map((leg) => leg.citySlug))];
  const hasHardConflict = issues.some((entry) =>
    [
      "empty_itinerary",
      "unknown_city",
      "invalid_timestamp",
      "invalid_range",
      "overlap",
      "transfer_buffer",
    ].includes(entry.code),
  );
  const hasAdvisory = issues.some((entry) => entry.code === "timezone_mismatch");
  const rescueActions = [...transferActions];
  if (citySlugs.length > 1 && !hasHardConflict) {
    rescueActions.push({
      type: "confirm_transfer",
      messageKey: "multiCityPlanner.rescueConfirmTransfer",
    });
  }
  if (hasHardConflict && citySlugs.length > 1) {
    rescueActions.push({
      type: "choose_one_city",
      messageKey: "multiCityPlanner.rescueChooseOneCity",
    });
  }

  return {
    status: hasHardConflict
      ? "conflict"
      : citySlugs.length > 1 || hasAdvisory
        ? "needs_concierge"
        : "ready",
    availability: "not_checked",
    legs,
    citySlugs,
    issues,
    rescue: { available: rescueActions.length > 0, actions: rescueActions },
  };
}
