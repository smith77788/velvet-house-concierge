/** Whether a profile is in the top right now (its placement has not ended). */
export function isTopNow(p: { top_until: string | Date | null }, now = Date.now()): boolean {
  return !!p.top_until && new Date(p.top_until).getTime() > now;
}
