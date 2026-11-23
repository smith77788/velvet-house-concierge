// Telegram accepts Web App buttons ONLY with an https:// URL. If WEBAPP_URL is
// set as a bare host (e.g. "x.up.railway.app"), every reply carrying the button
// is rejected with 400 and the bot looks silent — so it is normalized here, in
// one place shared by the bot and the server-side senders. An international
// domain (dúbai.online) is turned into its ASCII form (xn--dbai-qra.online),
// which every Telegram client opens.
export function normalizeWebAppUrl(raw?: string): string {
  const v = (raw || "").trim().replace(/\/+$/, "");
  if (!v) return "";
  let out: string;
  if (/^https:\/\//i.test(v)) out = v;
  else if (/^http:\/\//i.test(v)) out = v.replace(/^http:\/\//i, "https://");
  else out = `https://${v}`;
  try {
    const u = new URL(out);
    return `${u.origin}${u.pathname === "/" ? "" : u.pathname.replace(/\/+$/, "")}${u.search}`;
  } catch {
    return out;
  }
}

/** The Mini App / site base URL from WEBAPP_URL, normalized; "" when unset. */
export function webAppUrl(): string {
  return normalizeWebAppUrl(process.env.WEBAPP_URL);
}
