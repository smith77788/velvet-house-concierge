import type { ProfileRow } from "./profiles";
import { profileCitySlugs } from "./profile-locations";
import type { PriceGuide, PriceUnit } from "./price-guide";

// Content-based discovery: how close two profiles are, and what to recommend
// from the guest's own taste (the profiles they saved or opened). Everything
// here is pure and deterministic — no network, no personal data leaves the
// device — so it runs the same on the server (SSR) and the client.
//
// This is the ceiling of content-based ranking on the attributes we have.
// Going further (true semantic similarity, or collaborative "guests like you")
// needs an embedding model or cross-guest interaction data at scale — neither
// available in this stack, so that is the technological limit, not a design gap.

/** Per-feature weights; they sum to 1 so an affinity is always in [0, 1]. */
const W = {
  city: 0.28,
  price: 0.16,
  age: 0.16,
  languages: 0.14,
  interests: 0.14,
  height: 0.06,
  vibe: 0.06,
} as const;

/** How many hours one "unit" of the price guide roughly spans, to compare rates. */
const UNIT_HOURS: Record<PriceUnit, number> = { hour: 1, "2h": 2, evening: 4, day: 12 };

/** An approximate hourly rate, so "from 30 000 за 2 часа" and "18 000 за час" compare. */
function hourlyRate(g: PriceGuide | null | undefined): { rate: number; currency: string } | null {
  if (!g || !(g.from > 0)) return null;
  return { rate: g.from / (UNIT_HOURS[g.unit] ?? 2), currency: g.currency };
}

/** Overlap of two small sets of tags, 0..1 (Jaccard). Empty on either side → 0. */
function jaccard(a: readonly string[], b: readonly string[]): number {
  if (!a.length || !b.length) return 0;
  const left = new Set(a.map((x) => x.toLowerCase().trim()).filter(Boolean));
  if (!left.size) return 0;
  let shared = 0;
  const right = new Set<string>();
  for (const raw of b) {
    const x = raw.toLowerCase().trim();
    if (!x || right.has(x)) continue;
    right.add(x);
    if (left.has(x)) shared++;
  }
  const union = left.size + right.size - shared;
  return union ? shared / union : 0;
}

/** 1 when identical, falling to 0 as the gap reaches `span`. */
const proximity = (a: number, b: number, span: number): number =>
  Math.max(0, 1 - Math.abs(a - b) / span);

function cityScore(a: ProfileRow, b: ProfileRow): number {
  const ca = profileCitySlugs(a);
  const cb = profileCitySlugs(b);
  if (ca.some((c) => cb.includes(c))) return 1;
  // Not the same city, but one can travel to meet in the other's: a soft match.
  return a.travelAvailable || b.travelAvailable ? 0.4 : 0;
}

function priceScore(a: ProfileRow, b: ProfileRow): number {
  const ra = hourlyRate(a.priceGuide);
  const rb = hourlyRate(b.priceGuide);
  // "On request" on either side is not evidence either way: stay neutral.
  if (!ra || !rb) return 0.5;
  if (ra.currency !== rb.currency) return 0.5;
  const hi = Math.max(ra.rate, rb.rate);
  const lo = Math.min(ra.rate, rb.rate);
  if (hi <= 0) return 0.5;
  // Same band → ~1; roughly 3× apart → ~0. A smooth, ratio-based closeness.
  return Math.max(0, 1 - Math.log(hi / lo) / Math.log(3));
}

function vibeScore(a: ProfileRow, b: ProfileRow): number {
  let s = 0;
  if (a.availability === b.availability) s += 0.45;
  if (!!a.top === !!b.top && !!a.featured === !!b.featured) s += 0.25;
  if (a.trustStatus === b.trustStatus) s += 0.3;
  return Math.min(1, s);
}

/**
 * How alike two profiles are, 0..1, from the attributes a guest actually
 * chooses on: city, price band, age, languages, interests, height, and vibe.
 */
export function profileAffinity(a: ProfileRow, b: ProfileRow): number {
  if (a.id === b.id) return 1;
  const height = a.heightCm && b.heightCm ? proximity(a.heightCm, b.heightCm, 20) : 0.5; // unknown → neutral
  return (
    W.city * cityScore(a, b) +
    W.price * priceScore(a, b) +
    W.age * proximity(a.age, b.age, 12) +
    W.languages * jaccard(a.languages, b.languages) +
    W.interests * jaccard(a.interests, b.interests) +
    W.height * height +
    W.vibe * vibeScore(a, b)
  );
}

/** A quality bump so, among equally-alike profiles, the better-kept show first. */
const standing = (p: ProfileRow): number =>
  (p.top ? 0.05 : 0) +
  (p.featured ? 0.03 : 0) +
  (p.availability === "available" ? 0.02 : p.availability === "limited" ? 0.01 : 0);

/**
 * Profiles most like `profile`, best first. Deterministic (stable index
 * tie-break) so SSR and the client agree. Draft/placeholder rows are excluded.
 */
export function similarTo(list: ProfileRow[], profile: ProfileRow, limit = 6): ProfileRow[] {
  return list
    .filter((p) => p.id !== profile.id && p.status !== "draft")
    .map((p, i) => ({ p, s: profileAffinity(profile, p) + standing(p), i }))
    .sort((a, b) => b.s - a.s || a.i - b.i)
    .slice(0, Math.max(0, limit))
    .map((x) => x.p);
}

/**
 * Personal recommendations from the guest's own taste: the profiles they saved
 * or recently opened (`seedIds`, most recent first). Each candidate is scored
 * by its affinity to those seeds, with more recent seeds weighing more, and the
 * seeds themselves left out so the row is always something new to discover.
 */
export function recommendFor(
  list: ProfileRow[],
  seedIds: readonly string[],
  limit = 12,
): ProfileRow[] {
  const byId = new Map(list.map((p) => [p.id, p]));
  const seen = new Set<string>();
  // De-dupe seeds, keep most-recent-first order, resolve to live profiles.
  const seeds: { p: ProfileRow; w: number }[] = [];
  for (const id of seedIds) {
    if (seen.has(id)) continue;
    seen.add(id);
    const p = byId.get(id);
    if (p && p.status !== "draft") seeds.push({ p, w: 1 / (1 + seeds.length * 0.5) });
  }
  if (!seeds.length) return [];
  const wsum = seeds.reduce((t, s) => t + s.w, 0);
  const scored = list
    .filter((p) => p.status !== "draft" && !seen.has(p.id))
    .map((p, i) => {
      const relevance = seeds.reduce((t, s) => t + s.w * profileAffinity(s.p, p), 0) / wsum;
      return { p, s: relevance + standing(p), i };
    })
    .sort((a, b) => b.s - a.s || a.i - b.i);
  // Diversify (Maximal Marginal Relevance): a row of four near-identical
  // profiles is a worse find than four relevant but different ones. Greedily
  // pick the most relevant item that is also least like what is already picked.
  return mmr(scored, Math.max(0, limit), 0.72);
}

/** Greedy MMR selection: balances relevance (`s`) against similarity to picks. */
function mmr(
  scored: { p: ProfileRow; s: number; i: number }[],
  limit: number,
  lambda: number,
): ProfileRow[] {
  const pool = [...scored];
  const picked: { p: ProfileRow; s: number; i: number }[] = [];
  while (picked.length < limit && pool.length) {
    let bestIdx = 0;
    let bestVal = -Infinity;
    for (let i = 0; i < pool.length; i++) {
      const c = pool[i];
      let maxSim = 0;
      for (const q of picked) {
        const a = profileAffinity(q.p, c.p);
        if (a > maxSim) maxSim = a;
      }
      const val = lambda * c.s - (1 - lambda) * maxSim;
      // Deterministic: ties go to the higher base score, then catalogue order.
      if (val > bestVal + 1e-9 || (Math.abs(val - bestVal) <= 1e-9 && c.i < pool[bestIdx].i)) {
        bestVal = val;
        bestIdx = i;
      }
    }
    picked.push(pool.splice(bestIdx, 1)[0]);
  }
  return picked.map((x) => x.p);
}
