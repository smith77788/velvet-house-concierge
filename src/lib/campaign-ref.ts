// The campaign a website visitor arrived with (?c=<code> or ?src=<code>),
// remembered in this browser for 30 days so a request sent later still
// credits the campaign. Only the short code is kept: nothing about the guest.

const KEY = "tc:campaign";
const TTL_MS = 30 * 24 * 60 * 60 * 1000;
const CODE = /^[a-z0-9_-]{1,40}$/;

export function campaignFromSearch(search: string): string | null {
  try {
    const q = new URLSearchParams(search);
    const raw = (q.get("c") ?? q.get("src") ?? "").trim().toLowerCase().replace(/^src_/, "");
    return CODE.test(raw) ? raw : null;
  } catch {
    return null;
  }
}

export function captureCampaignRef(): void {
  if (typeof window === "undefined") return;
  const code = campaignFromSearch(window.location.search);
  if (!code) return;
  try {
    localStorage.setItem(KEY, JSON.stringify({ code, at: Date.now() }));
  } catch {
    /* storage blocked: the request just goes without a campaign */
  }
}

export function getCampaignRef(now = Date.now()): string | null {
  if (typeof window === "undefined") return null;
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? "null") as {
      code?: string;
      at?: number;
    } | null;
    if (!v?.code || !CODE.test(v.code) || !v.at || now - v.at > TTL_MS) return null;
    return v.code;
  } catch {
    return null;
  }
}
