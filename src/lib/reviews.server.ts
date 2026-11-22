import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import {
  EMPTY_SUMMARY,
  listApproved,
  reviewSummary,
  type PublicReview,
  type ReviewSummary,
} from "@/server/reviews";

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

/** Rating, count and a few latest words of the agency's verified guests. */
export const fetchReviewSummary = createServerFn({ method: "GET" }).handler(
  async (): Promise<ReviewSummary> => {
    try {
      return await reviewSummary();
    } catch (e) {
      console.error("fetchReviewSummary failed:", e);
      return EMPTY_SUMMARY;
    }
  },
);
