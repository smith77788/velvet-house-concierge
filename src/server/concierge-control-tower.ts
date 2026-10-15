import {
  parseSmartSearch,
  type SmartSearchFilters,
  type SmartSearchLocale,
  type SmartSearchResult,
} from "./smart-search";

export type ControlTowerStatus = "ready" | "clarify" | "manager_review";
export type ControlTowerHandoffReason =
  "insufficient_constraints" | "ambiguous_terms" | "scenario_needs_manager";

export type ControlTowerExplanation = {
  key: "city" | "age" | "language" | "period" | "request_type" | "unresolved";
  value: string;
  source: "deterministic_parser";
  confidence: "high" | "medium" | "low";
};

export type ConciergeControlTowerResult = {
  query: string;
  locale: SmartSearchLocale;
  engine: "deterministic_fallback";
  status: ControlTowerStatus;
  filters: SmartSearchFilters;
  explanations: ControlTowerExplanation[];
  unresolved: string[];
  handoffReason: ControlTowerHandoffReason | null;
  reply: string;
  parser: Pick<SmartSearchResult, "confidence" | "needsClarification">;
};

const REQUEST_TYPES_REQUIRING_MANAGER = new Set(["availability_check", "pricing", "booking"]);

function unresolvedLabels(parsed: SmartSearchResult): string[] {
  const raw: unknown = parsed.unresolved;
  if (!Array.isArray(raw)) return [];
  return raw
    .map((item) => {
      if (typeof item === "string") return item;
      if (item && typeof item === "object" && "value" in item)
        return String((item as { value: unknown }).value);
      return String(item);
    })
    .filter(Boolean);
}

function statusFor(
  parsed: SmartSearchResult,
): Pick<ConciergeControlTowerResult, "status" | "handoffReason"> {
  if (REQUEST_TYPES_REQUIRING_MANAGER.has(parsed.filters.requestType)) {
    return { status: "manager_review", handoffReason: "scenario_needs_manager" };
  }
  if (parsed.needsClarification || parsed.confidence === "low") {
    return {
      status: "clarify",
      handoffReason: parsed.query ? "ambiguous_terms" : "insufficient_constraints",
    };
  }
  if (parsed.unresolved.length >= 4 && parsed.confidence !== "high") {
    return { status: "manager_review", handoffReason: "ambiguous_terms" };
  }
  return { status: "ready", handoffReason: null };
}

function explain(parsed: SmartSearchResult, locale: SmartSearchLocale): ControlTowerExplanation[] {
  const confidence = parsed.confidence;
  const unresolved = unresolvedLabels(parsed);
  const values: ControlTowerExplanation[] = [];
  if (parsed.filters.citySlugs.length)
    values.push({
      key: "city",
      value: parsed.filters.citySlugs.join(", "),
      source: "deterministic_parser",
      confidence,
    });
  if (parsed.filters.age)
    values.push({
      key: "age",
      value:
        parsed.filters.age.min === parsed.filters.age.max
          ? String(parsed.filters.age.min)
          : `${parsed.filters.age.min}-${parsed.filters.age.max}`,
      source: "deterministic_parser",
      confidence,
    });
  if (parsed.filters.languages.length)
    values.push({
      key: "language",
      value: parsed.filters.languages.join(", "),
      source: "deterministic_parser",
      confidence,
    });
  if (parsed.filters.period)
    values.push({
      key: "period",
      value: `${parsed.filters.period.from}${parsed.filters.period.to !== parsed.filters.period.from ? `–${parsed.filters.period.to}` : ""}`,
      source: "deterministic_parser",
      confidence,
    });
  if (parsed.filters.requestType !== "profile_search")
    values.push({
      key: "request_type",
      value: parsed.filters.requestType,
      source: "deterministic_parser",
      confidence,
    });
  if (unresolved.length)
    values.push({
      key: "unresolved",
      value: unresolved.join(", "),
      source: "deterministic_parser",
      confidence: "low",
    });
  // Keep locale in the contract so a future model adapter cannot silently
  // return a response in another language.
  void locale;
  return values;
}

/**
 * Control Tower decision boundary. The first implementation is intentionally
 * a fast deterministic fallback: no model call, no invented inventory and no
 * sensitive inference. A later engine may enrich this envelope only if it
 * preserves the same filters and handoff policy.
 */
export function buildConciergeControlTower(
  query: string,
  options: { locale?: SmartSearchLocale; referenceDate?: Date } = {},
): ConciergeControlTowerResult {
  const parsed = parseSmartSearch(query, options);
  const decision = statusFor(parsed);
  const unresolved = unresolvedLabels(parsed);
  return {
    query: parsed.query,
    locale: parsed.locale,
    engine: "deterministic_fallback",
    status: decision.status,
    filters: parsed.filters,
    explanations: explain(parsed, parsed.locale),
    unresolved,
    handoffReason: decision.handoffReason,
    reply: parsed.reply,
    parser: { confidence: parsed.confidence, needsClarification: parsed.needsClarification },
  };
}
