// Access to the private catalogue is sold forever. Such access is stored with
// a fixed far-future expiry, so the same "expires after now" checks keep
// working; this tells it apart from a real end date (old 30-day / 12-month
// grants, a manager's trial, a 48-hour guest pass). Safe for the browser.

/** The expiry stored for access bought "forever". */
export const FOREVER_UNTIL_ISO = "9999-12-31T00:00:00.000Z";

const FOREVER_MS = Date.parse(FOREVER_UNTIL_ISO);

/** Whether an expiry is the "forever" one rather than a real date. */
export function isForever(d: Date | string | null | undefined): boolean {
  if (!d) return false;
  const t = new Date(d).getTime();
  return Number.isFinite(t) && t >= FOREVER_MS - 86_400_000;
}
