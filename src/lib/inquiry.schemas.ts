import { z } from "zod";
import { conciergeBriefSchema } from "./concierge-brief";

// Input schema of a private request. In its own module (outside src/server)
// so the inquiry server functions can extend it without pulling server code
// into the client environment.

const str = (max: number) => z.string().trim().max(max);

export const inquirySchema = z.object({
  profileId: z.string().trim().max(64).nullish(),
  profileName: str(120).nullish(),
  name: str(120).min(2),
  city: str(120).min(2),
  date: str(40).nullish(),
  duration: str(60).nullish(),
  language: str(40).nullish(),
  method: z.enum(["telegram", "whatsapp", "phone", "email"]).catch("telegram"),
  contact: str(200).min(3),
  notes: str(2000).nullish(),
  /** Structured quick-match context; free-form notes remain separate. */
  brief: conciergeBriefSchema.nullish(),
  locale: str(8).catch("ru"),
  // Accepted by server callers that can generate a retry token. The value is
  // never persisted or sent to managers; the request fields remain the source
  // of truth for legacy callers that do not send one.
  idempotencyKey: str(128).nullish(),
});

export type Inquiry = z.infer<typeof inquirySchema>;
