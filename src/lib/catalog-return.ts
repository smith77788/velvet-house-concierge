// Remembers where the guest left the catalogue, so "back" from a profile returns
// to the same filters and scroll position instead of a reset catalogue.

type Exit = { search: Record<string, unknown>; at: number };

let exit: Exit | null = null;

/** Called by the catalogue when it is left (unmounted), with its URL filters. */
export function rememberCatalogExit(search: Record<string, unknown>): void {
  exit = { search, at: Date.now() };
}

/** The filters the catalogue had when the guest last left it ({} if never). */
export function lastCatalogSearch(): Record<string, unknown> {
  return exit?.search ?? {};
}

/**
 * True when the page being opened right now was reached straight from the
 * catalogue: going back is then a plain history step (scroll position kept).
 */
export function cameFromCatalog(now = Date.now()): boolean {
  return !!exit && now - exit.at < 3000;
}

// The order the catalogue showed its results in, so a profile opened from it
// can step to the previous / next one without going back to the list.
let order: string[] = [];

/** Called by the catalogue whenever its visible result order changes. */
export function rememberCatalogOrder(ids: readonly string[]): void {
  order = ids.slice(0, 500);
}

/**
 * Neighbours of `id` in the last catalogue order, or null when the profile was
 * not part of it (opened from a link, the home screen, a chat).
 */
export function catalogNeighbours(
  id: string,
): { prev: string | null; next: string | null; index: number; total: number } | null {
  const i = order.indexOf(id);
  if (i < 0 || order.length < 2) return null;
  return {
    prev: i > 0 ? order[i - 1] : null,
    next: i < order.length - 1 ? order[i + 1] : null,
    index: i,
    total: order.length,
  };
}

/** Test hook: forget the remembered order. */
export function resetCatalogOrder(): void {
  order = [];
}
