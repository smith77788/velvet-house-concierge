import { getCity } from "./cities";
import { tg, type TelegramLocationManager } from "./telegram";

// "Near me" in the catalogue: Telegram's LocationManager (Bot API 8.0) asks
// the guest once, the phone answers with coordinates, and the nearest
// catalogue city is picked right here on the device. The coordinates are
// never sent anywhere, not even to our server.

/** City centres of the built-in cities. Cities the owner adds have none. */
export const CITY_COORDS: Record<string, [number, number]> = {
  moscow: [55.7558, 37.6173],
  "saint-petersburg": [59.9343, 30.3351],
  sochi: [43.5855, 39.7231],
  ekaterinburg: [56.8389, 60.6057],
  kazan: [55.7963, 49.1088],
  novosibirsk: [55.0084, 82.9357],
  dubai: [25.2048, 55.2708],
  "abu-dhabi": [24.4539, 54.3773],
  phuket: [7.8804, 98.3923],
};

/** Farther than this from every city: "no catalogue city near you". */
export const NEAR_KM = 200;

/** Great-circle distance in km. */
export function distanceKm(a: [number, number], b: [number, number]): number {
  const rad = Math.PI / 180;
  const dLat = (b[0] - a[0]) * rad;
  const dLon = (b[1] - a[1]) * rad;
  const h =
    Math.sin(dLat / 2) ** 2 + Math.cos(a[0] * rad) * Math.cos(b[0] * rad) * Math.sin(dLon / 2) ** 2;
  return 2 * 6371 * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** Nearest known city within NEAR_KM, or null. Only cities that exist right now count. */
export function nearestCity(
  at: [number, number],
  coords: Record<string, [number, number]> = CITY_COORDS,
  exists: (slug: string) => boolean = (s) => !!getCity(s),
): string | null {
  let best: string | null = null;
  let bestKm = NEAR_KM;
  for (const [slug, c] of Object.entries(coords)) {
    if (!exists(slug)) continue;
    const km = distanceKm(at, c);
    if (km <= bestKm) {
      best = slug;
      bestKm = km;
    }
  }
  return best;
}

function manager(): TelegramLocationManager | null {
  const w = tg();
  if (!w || !w.platform || w.platform === "unknown") return null;
  if (!w.isVersionAtLeast?.("8.0")) return null;
  return w.LocationManager ?? null;
}

let initPromise: Promise<TelegramLocationManager | null> | null = null;

/** Telegram's LocationManager when this device can tell where it is, else null. */
export function locationManager(): Promise<TelegramLocationManager | null> {
  initPromise ??= new Promise((resolve) => {
    const m = manager();
    if (!m) return resolve(null);
    const done = () => resolve(m.isLocationAvailable ? m : null);
    if (m.isInited) return done();
    try {
      m.init(done);
    } catch {
      resolve(null);
    }
  });
  return initPromise;
}

export type NearResult = { city: string } | { none: true } | { denied: true } | { failed: true };

/** Ask Telegram for the location and pick the nearest catalogue city. */
export async function findNearCity(): Promise<NearResult> {
  const m = await locationManager();
  if (!m) return { failed: true };
  const data = await new Promise<{ latitude: number; longitude: number } | null>((resolve) => {
    try {
      m.getLocation((d) => resolve(d ?? null));
    } catch {
      resolve(null);
    }
  });
  if (!data) return m.isAccessRequested && !m.isAccessGranted ? { denied: true } : { failed: true };
  const city = nearestCity([data.latitude, data.longitude]);
  return city ? { city } : { none: true };
}

export function openLocationSettings() {
  void locationManager().then((m) => {
    try {
      m?.openSettings();
    } catch {
      /* older clients */
    }
  });
}
