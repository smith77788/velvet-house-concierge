export const DISCLOSURE_CLAIM_CODES = [
  "trust.reviewed",
  "availability.snapshot",
  "quote.bound",
  "service-contract.current",
] as const;

export type DisclosureClaimCode = (typeof DISCLOSURE_CLAIM_CODES)[number];

export const DISCLOSURE_AUDIENCES = ["guest", "profile", "manager", "system"] as const;
export type DisclosureAudience = (typeof DISCLOSURE_AUDIENCES)[number];

export const DISCLOSURE_PURPOSES = [
  "request-room",
  "availability",
  "quote-review",
  "support",
] as const;
export type DisclosurePurpose = (typeof DISCLOSURE_PURPOSES)[number];
