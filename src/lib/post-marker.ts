// Per-post attribution for the ready-made inline posts. When a guest opens the
// Mini App from a shared post, the post's key rides along in the start
// parameter after a small marker, so we can count which post drove the open
// (see src/server/post-reach.ts). The marker is appended AFTER everything the
// existing parsers read (the section keyword and the sharer's referral), and it
// is stripped again before routing or referral crediting — so attribution never
// changes where the guest lands or who gets the referral.
//
// Telegram start parameters allow only A-Z a-z 0-9 _ - (max 64 chars), so the
// marker uses underscores: `<base>__p<key>` (post keys are lowercase letters).

export const POST_MARKER = "__p";

/** Keys are short lowercase words (girls, premium, concierge…). */
const POST_KEY_RE = /^[a-z]{2,20}$/;

/** `profiles_abcd2345` + `girls` → `profiles_abcd2345__pgirls`. */
export function withPostMarker(base: string, postKey: string): string {
  if (!POST_KEY_RE.test(postKey)) return base;
  return `${base}${POST_MARKER}${postKey}`;
}

/**
 * Split a start parameter into the part the old parsers expect and the post key
 * the marker carried, if any. Unmarked parameters pass through unchanged with a
 * null key, so every existing link keeps working.
 */
export function splitPostMarker(param: string | null | undefined): {
  base: string;
  postKey: string | null;
} {
  const p = param ?? "";
  const at = p.lastIndexOf(POST_MARKER);
  if (at < 0) return { base: p, postKey: null };
  const key = p.slice(at + POST_MARKER.length);
  if (!POST_KEY_RE.test(key)) return { base: p, postKey: null };
  return { base: p.slice(0, at), postKey: key };
}
