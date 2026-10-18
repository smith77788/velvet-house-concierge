// A half-filled request survives closing the tab or the Mini App: the guest
// comes back to what they typed instead of an empty form. Kept only on the
// guest's own device, for a day, and cleared as soon as the request is sent.
// Contact details are not part of the draft (they are remembered separately,
// and only after a request is sent).

export type InquiryDraft = {
  date: string;
  duration: string;
  language: string;
  notes: string;
  budget: string;
};

export const DRAFT_TTL_MS = 24 * 60 * 60 * 1000;
const PREFIX = "vh_draft:";
const FIELDS = ["date", "duration", "language", "notes", "budget"] as const;

export const draftKey = (profileId?: string | null) => `${PREFIX}${profileId || "general"}`;

/** True when the guest has typed something worth keeping. */
export function draftHasContent(d: Partial<InquiryDraft>): boolean {
  return FIELDS.some((k) => typeof d[k] === "string" && d[k]!.trim() !== "");
}

/** A stored draft, if still fresh and well-formed; a past date is dropped. */
export function parseDraft(raw: string | null, now = Date.now(), today = ""): InquiryDraft | null {
  if (!raw) return null;
  try {
    const v = JSON.parse(raw) as Record<string, unknown>;
    if (typeof v.at !== "number" || now - v.at > DRAFT_TTL_MS || now < v.at - 60_000) return null;
    const out: InquiryDraft = { date: "", duration: "", language: "", notes: "", budget: "" };
    for (const k of FIELDS)
      if (typeof v[k] === "string") out[k] = (v[k] as string).slice(0, k === "notes" ? 2000 : 120);
    if (out.date && (!/^\d{4}-\d{2}-\d{2}$/.test(out.date) || (today && out.date < today)))
      out.date = "";
    return draftHasContent(out) ? out : null;
  } catch {
    return null;
  }
}

export function loadDraft(
  profileId: string | null | undefined,
  today: string,
): InquiryDraft | null {
  try {
    return parseDraft(localStorage.getItem(draftKey(profileId)), Date.now(), today);
  } catch {
    return null;
  }
}

export function saveDraft(profileId: string | null | undefined, d: InquiryDraft): void {
  try {
    if (draftHasContent(d))
      localStorage.setItem(draftKey(profileId), JSON.stringify({ ...d, at: Date.now() }));
    else localStorage.removeItem(draftKey(profileId));
  } catch {
    /* private mode or storage full */
  }
}

export function clearDraft(profileId: string | null | undefined): void {
  try {
    localStorage.removeItem(draftKey(profileId));
  } catch {
    /* ignore */
  }
}

/** Notes as sent to the managers: the budget, when given, leads. */
export function notesWithBudget(notes: string, budget: string, locale = "ru"): string {
  const b = budget.trim();
  const n = notes.trim();
  if (!b) return n;
  const label = locale === "ru" ? "Бюджет" : locale === "ar" ? "الميزانية" : "Budget";
  return [`${label}: ${b}`, n].filter(Boolean).join("\n");
}

export type LatestDraft = { profileId: string | null; draft: InquiryDraft; at: number };

/**
 * The most recently edited unsent request on this device, if any, so the home
 * screen can offer to finish it. `entries` is [key, raw value] pairs.
 */
export function pickLatestDraft(
  entries: Iterable<[string, string | null]>,
  now = Date.now(),
  today = "",
): LatestDraft | null {
  let best: LatestDraft | null = null;
  for (const [key, raw] of entries) {
    if (!key.startsWith(PREFIX)) continue;
    const draft = parseDraft(raw, now, today);
    if (!draft) continue;
    const at = (JSON.parse(raw!) as { at: number }).at;
    const id = key.slice(PREFIX.length);
    if (!best || at > best.at) best = { profileId: id === "general" ? null : id, draft, at };
  }
  return best;
}

export function loadLatestDraft(today: string): LatestDraft | null {
  try {
    const entries: [string, string | null][] = [];
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (key?.startsWith(PREFIX)) entries.push([key, localStorage.getItem(key)]);
    }
    return pickLatestDraft(entries, Date.now(), today);
  } catch {
    return null;
  }
}
