import { useSyncExternalStore } from "react";

// Profiles the guest opened recently, newest first, for the "Recently viewed"
// strip on the home screen. Only on this device (localStorage): nothing is
// sent to the server, and the guest can clear the list at any time.

const KEY = "vh:recent";
export const RECENT_MAX = 12;
const EMPTY: string[] = [];

let ids: string[] | null = null;
const listeners = new Set<() => void>();

/** Ids from storage, dropping anything malformed. */
export function parseRecent(raw: string | null | undefined): string[] {
  try {
    const v: unknown = JSON.parse(raw || "[]");
    if (!Array.isArray(v)) return [];
    const out: string[] = [];
    for (const x of v) {
      if (typeof x === "string" && x && x.length <= 128 && !out.includes(x)) out.push(x);
    }
    return out.slice(0, RECENT_MAX);
  } catch {
    return [];
  }
}

/** The list with `id` moved to the front. */
export function pushRecent(list: string[], id: string): string[] {
  return [id, ...list.filter((x) => x !== id)].slice(0, RECENT_MAX);
}

function load(): string[] {
  if (ids) return ids;
  try {
    ids = parseRecent(localStorage.getItem(KEY));
  } catch {
    ids = [];
  }
  return ids;
}

function save(next: string[]): void {
  ids = next;
  try {
    if (next.length) localStorage.setItem(KEY, JSON.stringify(next));
    else localStorage.removeItem(KEY);
  } catch {
    /* private mode: the list lives for this tab only */
  }
  for (const l of listeners) l();
}

export function addRecent(id: string): void {
  const cur = load();
  if (cur[0] === id) return;
  save(pushRecent(cur, id));
}

export function clearRecent(): void {
  save([]);
}

function subscribe(cb: () => void): () => void {
  listeners.add(cb);
  // Another tab changed the list.
  const onStorage = (e: StorageEvent) => {
    if (e.key !== KEY) return;
    ids = parseRecent(e.newValue);
    cb();
  };
  window.addEventListener("storage", onStorage);
  return () => {
    listeners.delete(cb);
    window.removeEventListener("storage", onStorage);
  };
}

/** Recently opened profile ids (empty during SSR and the first render). */
export function useRecent(): string[] {
  return useSyncExternalStore(subscribe, load, () => EMPTY);
}
