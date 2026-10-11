import { useCallback, useSyncExternalStore } from "react";
import { tg } from "./telegram";
import { syncFavorites } from "./activity";

// Saved profiles ("Сохранённые"). Kept in localStorage so it works on the
// website, and mirrored to Telegram CloudStorage inside the Mini App so the
// list follows the guest across their devices. Inside the Mini App the list is
// also saved to the guest's client card, so the concierge sees their taste.

const KEY = "vh:favorites";
const MAX = 100;

let ids: string[] = [];
let loaded = false;
const listeners = new Set<() => void>();

const parse = (raw: string | null | undefined): string[] => {
  try {
    const v = JSON.parse(raw || "[]");
    return Array.isArray(v) ? v.filter((x) => typeof x === "string").slice(0, MAX) : [];
  } catch {
    return [];
  }
};

function cloud() {
  const w = tg();
  return w?.CloudStorage && w.isVersionAtLeast?.("6.9") ? w.CloudStorage : null;
}

function emit() {
  for (const l of listeners) l();
}

function persist() {
  const raw = JSON.stringify(ids);
  try {
    localStorage.setItem(KEY, raw);
  } catch {
    /* private mode */
  }
  try {
    cloud()?.setItem(KEY, raw);
  } catch {
    /* older client */
  }
}

function load() {
  if (loaded || typeof window === "undefined") return;
  loaded = true;
  try {
    ids = parse(localStorage.getItem(KEY));
  } catch {
    ids = [];
  }
  try {
    cloud()?.getItem(KEY, (err, value) => {
      if (err || !value) return;
      const merged = [...new Set([...ids, ...parse(value)])].slice(0, MAX);
      if (merged.length !== ids.length) {
        ids = merged;
        persist();
        emit();
      }
    });
  } catch {
    /* older client */
  }
}

function subscribe(l: () => void) {
  load();
  listeners.add(l);
  return () => listeners.delete(l);
}

const EMPTY: string[] = [];
const snapshot = () => ids;
const serverSnapshot = () => EMPTY;

export function toggleFavorite(id: string) {
  load();
  ids = ids.includes(id) ? ids.filter((x) => x !== id) : [id, ...ids].slice(0, MAX);
  persist();
  emit();
  syncFavorites(ids);
}

/** The saved profile ids (newest first) and helpers. Empty during SSR. */
export function useFavorites() {
  const list = useSyncExternalStore(subscribe, snapshot, serverSnapshot);
  const has = useCallback((id: string) => list.includes(id), [list]);
  return { ids: list, has, toggle: toggleFavorite };
}
