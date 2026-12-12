const ROUTES = new Set([
  "profiles",
  "premium",
  "verify",
  "match",
  "services",
  "faq",
  "legal",
  "contact",
  "me",
  "send",
]);
const PROFILE = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

/** Legacy saved posts must open the known Mini App, not an unsigned browser page. */
export function canonicalSharedAppUrl(url: string, bot: string, app: string): string {
  if (!/^[A-Za-z0-9_]{5,32}$/.test(bot) || !app) return url;
  try {
    const link = new URL(url);
    if (
      link.origin !== new URL(app).origin ||
      link.protocol !== "https:" ||
      link.hash ||
      link.username ||
      link.password
    )
      return url;
    const path = link.pathname.replace(/^\//, "").replace(/\/$/, "");
    const id = /^profiles\/([^/]+)$/.exec(path)?.[1];
    const target =
      path === "send" && link.search === "?from=inline"
        ? "send"
        : link.search
          ? null
          : ROUTES.has(path)
            ? path
            : !path
              ? "home"
              : id && PROFILE.test(id)
                ? `p_${id.toLowerCase()}`
                : null;
    return target ? `https://t.me/${bot}?startapp=${target}` : url;
  } catch {
    return url;
  }
}
