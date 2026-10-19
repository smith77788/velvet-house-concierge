import type { QueryClient } from "@tanstack/react-query";

// Queries whose answer is the same for every visitor. Everything else in the
// cache may depend on who is signed in (closed catalogue, club access, chats,
// requests, admin data), so it must not outlive a website sign-in or sign-out.
const PUBLIC_QUERIES = new Set([
  "catalog",
  "site-content",
  "bot-username",
  "reviews",
  "service-catalog",
  "reply-time",
  "settings",
]);

export const isSessionScopedQuery = (key: readonly unknown[]): boolean =>
  !PUBLIC_QUERIES.has(String(key[0]));

/**
 * After signing in or out on the website: forget what was loaded for the
 * previous visitor and reload what is on screen for the new one. Without it a
 * member who just signed in would keep seeing an empty closed catalogue, and
 * after signing out on a shared device the closed profiles would stay in memory.
 */
export function resetSessionQueries(qc: QueryClient): Promise<void> {
  return qc.resetQueries({ predicate: (q) => isSessionScopedQuery(q.queryKey) });
}
