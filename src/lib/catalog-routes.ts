/**
 * Pages whose first paint lists profiles. Every other page (FAQ, contacts,
 * chats, admin…) used to carry the whole catalogue in its HTML too: with a
 * few hundred profiles that is megabytes on every page and most of the
 * server's render time.
 */
export function catalogOnFirstPaint(pathname: string): boolean {
  const path = pathname.replace(/\/+$/, "") || "/";
  return (
    path === "/" || /^\/(profiles|cities|book|compare|shortlist|match|premium|me)(\/|$)/.test(path)
  );
}
