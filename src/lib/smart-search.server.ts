import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { parseSmartSearch, type SmartSearchResult } from "@/server/smart-search";

export const smartSearchInput = z.object({
  query: z.string().trim().max(500),
  locale: z.enum(["ru", "en", "ar"]).optional(),
  referenceDate: z.string().datetime().optional(),
});

/**
 * Server boundary for the deterministic concierge parser. It deliberately
 * returns filters and a safe response only; catalogue lookup stays in the
 * caller so access control and paid-catalogue rules are not bypassed.
 */
export const smartSearch = createServerFn({ method: "POST" })
  .validator((data: unknown) => smartSearchInput.parse(data))
  .handler(({ data }): SmartSearchResult =>
    parseSmartSearch(data.query, {
      locale: data.locale,
      referenceDate: data.referenceDate ? new Date(data.referenceDate) : undefined,
    }),
  );
