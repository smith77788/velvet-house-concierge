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
