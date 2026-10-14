// Analytics event kinds, shared by the server and the schemas of its server
// functions. Kept outside src/server so client-side modules may import it.

export const EVENT_KINDS = [
  "profile_view",
  "price_click",
  "book_open",
  "share",
  "favorite",
  // Paid catalogue funnel. These events intentionally carry no user payload.
  "paywall_view",
  "access_request",
  "payment_started",
  "payment_approved",
  "catalogue_view",
] as const;
export type EventKind = (typeof EVENT_KINDS)[number];
