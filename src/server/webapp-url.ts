// Telegram accepts Web App buttons ONLY with an https:// URL. If WEBAPP_URL is
// set as a bare host (e.g. "x.up.railway.app"), every reply carrying the button
// is rejected with 400 and the bot looks silent — so it is normalized here, in
// one place shared by the bot and the server-side senders.
export function normalizeWebAppUrl(raw?: string): string {
  const v = (raw || "").trim().replace(/\/+$/, "");
  if (!v) return "";
  if (/^https:\/\//i.test(v)) return v;
  if (/^http:\/\//i.test(v)) return v.replace(/^http:\/\//i, "https://");
  return `https://${v}`;
}

/** The Mini App / site base URL from WEBAPP_URL, normalized; "" when unset. */
export function webAppUrl(): string {
  return normalizeWebAppUrl(process.env.WEBAPP_URL);
}
