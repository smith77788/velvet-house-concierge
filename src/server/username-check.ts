// Is a @username we want for our own bot still free? Asked by the owner with
// /usernames before claiming extra names in @BotFather. Only the public pages
// anyone can open are read (t.me/<name> and fragment.com/username/<name>), one
// name at a time with a pause, capped at a handful of names: this is a
// shortlist check for our brand, not a scanner.

export const USERNAME_SHORTLIST = [
  "TrumpCurvesApp",
  "TrumpCurvesAI",
  "TrumpCurvesAgent",
  "TrumpCurves_App",
  "CurvesConcierge",
];
export const USERNAME_CHECK_MAX = 8;

const NAME_RE = /^[a-z][a-z0-9_]{3,31}$/i;

export type TmeState = "taken" | "free" | "unknown";
export type FragmentState = "available" | "auction" | "sold" | "taken" | "none" | "unknown";
export type UsernameCheck = { name: string; tme: TmeState; fragment: FragmentState };

/** Usernames from free text ("@a, b c"), valid and de-duplicated, at most the cap. */
export function parseUsernames(raw: string): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const part of raw.split(/[\s,;]+/)) {
    const name = part.replace(/^@/, "").replace(/^(?:https?:\/\/)?t\.me\//i, "");
    if (!NAME_RE.test(name) || seen.has(name.toLowerCase())) continue;
    seen.add(name.toLowerCase());
    out.push(name);
    if (out.length >= USERNAME_CHECK_MAX) break;
  }
  return out;
}

/** t.me shows a title block only for an existing account, bot, group or channel. */
export function tmeState(html: string): TmeState {
  if (!/tgme_page/.test(html)) return "unknown";
  return /class="tgme_page_title"/.test(html) ? "taken" : "free";
}

/** Status of a name on Fragment, from the status badge of its page. */
export function fragmentState(html: string): FragmentState {
  const m = html.match(/tm-section-header-status[^"]*"[^>]*>([^<]+)</);
  if (!m) return /tm-main|fragment/i.test(html) ? "none" : "unknown";
  const s = m[1].trim().toLowerCase();
  if (s.includes("auction")) return "auction";
  if (s.includes("sale") || s.includes("available")) return "available";
  if (s.includes("sold")) return "sold";
  if (s.includes("taken") || s.includes("not available") || s.includes("unavailable"))
    return "taken";
  return "unknown";
}

type Fetch = (url: string) => Promise<{ ok: boolean; text: () => Promise<string> }>;

async function page(fetchImpl: Fetch, url: string): Promise<string | null> {
  try {
    const res = await fetchImpl(url);
    return res.ok ? await res.text() : null;
  } catch {
    return null;
  }
}

export async function checkUsernames(
  names: string[],
  opts: { fetch?: Fetch; pauseMs?: number } = {},
): Promise<UsernameCheck[]> {
  const fetchImpl: Fetch =
    opts.fetch ??
    ((url) =>
      fetch(url, {
        headers: { "user-agent": "Mozilla/5.0" },
        redirect: "follow",
        // A page that never answers must not hold the check forever.
        signal: AbortSignal.timeout(10_000),
      }));
  const pause = opts.pauseMs ?? 1500;
  const out: UsernameCheck[] = [];
  for (const [i, name] of names.slice(0, USERNAME_CHECK_MAX).entries()) {
    if (i > 0 && pause > 0) await new Promise((r) => setTimeout(r, pause));
    const tme = await page(fetchImpl, `https://t.me/${name}`);
    const frag = await page(fetchImpl, `https://fragment.com/username/${name.toLowerCase()}`);
    out.push({
      name,
      tme: tme === null ? "unknown" : tmeState(tme),
      fragment: frag === null ? "unknown" : fragmentState(frag),
    });
  }
  return out;
}

/** One line per name for the owner, in Russian. */
export function usernameReport(rows: UsernameCheck[]): string {
  const frag: Record<FragmentState, string> = {
    available: "на Fragment продаётся",
    auction: "на Fragment аукцион",
    sold: "на Fragment продано",
    taken: "на Fragment занято",
    none: "на Fragment не выставлено",
    unknown: "Fragment не ответил",
  };
  const lines = rows.map((r) => {
    const icon = r.tme === "free" ? "✅" : r.tme === "taken" ? "❌" : "❔";
    const tme = r.tme === "free" ? "свободно" : r.tme === "taken" ? "занято" : "t.me не ответил";
    return `${icon} @${r.name}: ${tme}, ${frag[r.fragment]}`;
  });
  return [
    "Проверка юзернеймов:",
    ...lines,
    "",
    "Свободное имя занимайте в @BotFather → /mybots → бот → Bot Settings. Если BotFather отправляет на Fragment, имя покупается там и привязывается кнопкой Assign to bot.",
  ].join("\n");
}
