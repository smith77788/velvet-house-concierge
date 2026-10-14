import { LOCALE_REGISTRY, type LocaleCode } from "../site";
import { ru, type DictKey } from "./ru";

// Russian is the source of truth and the final fallback, so it ships in the
// main bundle. The other dictionaries are separate chunks: a page loads only
// the language it shows (plus that language's fallback, e.g. ar -> en).
// The server awaits them in the root route's beforeLoad; the client awaits
// the URL's language before hydrating (router `hydrate` option) and on a
// language switch.

export type Dictionary = Partial<Record<DictKey, string>>;

const loaders: Record<Exclude<LocaleCode, "ru">, () => Promise<Dictionary>> = {
  en: () => import("./en").then((m) => m.en),
  ar: () => import("./ar").then((m) => m.ar),
};

const dicts: Partial<Record<LocaleCode, Dictionary>> = { ru };
const pending = new Map<LocaleCode, Promise<void>>();
const listeners = new Set<() => void>();

/** Dictionary of a locale if it is already loaded (Russian always is). */
export function loadedDict(locale: LocaleCode): Dictionary | undefined {
  return dicts[locale];
}

/** True when the locale and its fallback chain can be rendered right now. */
export function isLocaleLoaded(locale: LocaleCode): boolean {
  for (let l: LocaleCode | undefined = locale; l; l = LOCALE_REGISTRY[l]?.fallback) {
    if (!dicts[l]) return false;
  }
  return true;
}

function loadOne(locale: LocaleCode): Promise<void> {
  if (dicts[locale]) return Promise.resolve();
  const load = loaders[locale as Exclude<LocaleCode, "ru">];
  if (!load) return Promise.resolve();
  let p = pending.get(locale);
  if (!p) {
    p = load().then(
      (dict) => {
        dicts[locale] = dict;
        pending.delete(locale);
        listeners.forEach((fn) => fn());
      },
      (error: unknown) => {
        // Not cached: the next navigation retries. Until then the page
        // renders the Russian fallback instead of failing.
        pending.delete(locale);
        console.error(`Failed to load the "${locale}" dictionary`, error);
      },
    );
    pending.set(locale, p);
  }
  return p;
}

/** Load a locale's dictionary and its fallback chain. Never rejects. */
export function loadLocale(locale: LocaleCode): Promise<void> {
  const chain: Promise<void>[] = [];
  for (let l: LocaleCode | undefined = locale; l; l = LOCALE_REGISTRY[l]?.fallback) {
    chain.push(loadOne(l));
  }
  return Promise.all(chain).then(() => undefined);
}

/** Subscribe to dictionary loads (for useSyncExternalStore). */
export function subscribeLocales(fn: () => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}
