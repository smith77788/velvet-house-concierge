import { contactKey } from "@/lib/contact-key";
import { blindIndex, seal } from "./data-crypto";

// A lead's contact as it is stored: sealed with DATA_KEY (data-crypto.ts) plus
// a keyed hash of its normalised form, so the risk check and the CRM search
// can still find «the same phone / @username / e-mail» without reading the
// column in the clear. Without DATA_KEY both are what they were before:
// the plain contact and no index.

export function contactIndex(method: string | null | undefined, contact: string): string | null {
  const key = contactKey(method, contact);
  return key ? blindIndex(`${key.kind}:${key.value}`) : null;
}

/** Columns to write for a lead's contact. */
export function sealedContact(
  method: string | null | undefined,
  contact: string,
): { contact: string; contact_key: string | null } {
  return { contact: seal(contact), contact_key: contactIndex(method, contact) };
}

/**
 * Blind indexes a free-text CRM search could mean: the query read as a phone,
 * an @username and an e-mail. Empty without DATA_KEY.
 */
export function searchIndexes(query: string): string[] {
  const q = query.trim();
  if (!q) return [];
  const out = new Set<string>();
  for (const method of ["phone", "telegram", "email"]) {
    const i = contactIndex(method, q);
    if (i) out.add(i);
  }
  return [...out];
}
