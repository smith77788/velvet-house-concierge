import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { listApproved, type PublicReview } from "@/server/reviews";

/** Approved guest reviews: of one profile, or the agency's latest. */
export const fetchReviews = createServerFn({ method: "GET" })
  .validator((d: unknown) => z.object({ profileId: z.string().max(64).optional() }).parse(d ?? {}))
  .handler(async ({ data }): Promise<PublicReview[]> => {
    try {
      return await listApproved(data.profileId, data.profileId ? 30 : 6);
    } catch (e) {
      console.error("fetchReviews failed:", e);
      return [];
    }
  });
