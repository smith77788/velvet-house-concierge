import { useSyncExternalStore } from "react";

// Privacy shield: protection from a stranger's glance at the screen.
// - Panic: one tap (or Esc twice) swaps the app for a plain "Notes" screen.
// - Veil: the screen is blurred while the app is in the background, so the
//   app switcher and a glance at an unattended phone show nothing.
// - Discreet photos: profile photos stay blurred until touched (metro, office).
// - Discreet tab: the browser tab, bookmarks and history show "Notes" with a
//   plain icon instead of the brand.
// Everything is local to the device: nothing is sent to the server.

export type ShieldPrefs = { veil: boolean; blurPhotos: boolean; discreetTab: boolean };
export type ShieldState = { panic: boolean; prefs: ShieldPrefs };

export const SHIELD_STORAGE_KEY = "vh_privacy";
export const DEFAULT_PREFS: ShieldPrefs = { veil: true, blurPhotos: false, discreetTab: false };
/** Two Esc presses within this window toggle the cover. */
export const DOUBLE_PRESS_MS = 600;

export function parsePrefs(raw: string | null | undefined): ShieldPrefs {
  if (!raw) return { ...DEFAULT_PREFS };
  try {
    const v = JSON.parse(raw) as Partial<Record<keyof ShieldPrefs, unknown>>;
    return {
      veil: typeof v?.veil === "boolean" ? v.veil : DEFAULT_PREFS.veil,
      blurPhotos: typeof v?.blurPhotos === "boolean" ? v.blurPhotos : DEFAULT_PREFS.blurPhotos,
      discreetTab: typeof v?.discreetTab === "boolean" ? v.discreetTab : DEFAULT_PREFS.discreetTab,
    };
  } catch {
    return { ...DEFAULT_PREFS };
  }
}

/** Returns a key handler that reports true on the second Esc within the window. */
export function doublePressDetector(windowMs = DOUBLE_PRESS_MS) {
  let last = -Infinity;
  return (key: string, now: number): boolean => {
    if (key !== "Escape") {
      last = -Infinity;
      return false;
    }
    if (now - last <= windowMs) {
      last = -Infinity;
      return true;
    }
    last = now;
    return false;
  };
}

const SERVER_STATE: ShieldState = { panic: false, prefs: DEFAULT_PREFS };
let state: ShieldState = SERVER_STATE;
let loaded = false;
const listeners = new Set<() => void>();

function load() {
  if (loaded || typeof window === "undefined") return;
  loaded = true;
  let raw: string | null = null;
  try {
    raw = window.localStorage.getItem(SHIELD_STORAGE_KEY);
  } catch {
    /* storage blocked: defaults */
  }
  state = { panic: false, prefs: parsePrefs(raw) };
}

function set(next: ShieldState) {
  state = next;
  for (const l of listeners) l();
}

export function getShield(): ShieldState {
  load();
  return state;
}

export function setPanic(panic: boolean) {
  load();
  if (state.panic !== panic) set({ ...state, panic });
}

export function setShieldPref<K extends keyof ShieldPrefs>(key: K, value: ShieldPrefs[K]) {
  load();
  const prefs = { ...state.prefs, [key]: value };
  try {
    window.localStorage.setItem(SHIELD_STORAGE_KEY, JSON.stringify(prefs));
  } catch {
    /* kept for this visit only */
  }
  set({ ...state, prefs });
}

export function useShield(): ShieldState {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    getShield,
    () => SERVER_STATE,
  );
}
