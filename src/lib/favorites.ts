import { useCallback, useSyncExternalStore } from "react";
import { tg } from "./telegram";
import { syncFavorites } from "./activity";

// Saved profiles ("Сохранённые"). Kept in localStorage so it works on the
// website, and mirrored to Telegram CloudStorage inside the Mini App so the
// list follows the guest across their devices. Inside the Mini App the list is
// also saved to the guest's client card, so the concierge sees their taste.
//
// Every id carries the time of its last change: a positive number is "saved
// at", a negative one is "removed at" (a tombstone, seconds since the epoch).
// Devices merge by keeping the newer change per id, so a profile removed on
// one device is not brought back by another device's older copy.

/** Pre-tombstone format: a plain array of ids, newest first. Still written for older tabs. */
const LEGACY_KEY = "vh:favorites";
const KEY = "vh:favorites:v2";
// CloudStorage keys allow only A-Z, a-z, 0-9, "_" and "-"; values are capped at
// 4096 characters, so the map is spread over a few keys.
const CLOUD_KEYS = ["vh_fav_0", "vh_fav_1", "vh_fav_2", "vh_fav_3"];
const CLOUD_CHUNK = 4000;
const MAX = 100;
const MAX_TOMBSTONES = 150;
const TOMBSTONE_TTL = 180 * 24 * 3600;

type Changes = Record<string, number>;

let changes: Changes = {};
let ids: string[] = [];
let loaded = false;
let cloudLoaded = false;
// The signed-in guest's list from their client card has been merged in.
let serverMerged = false;
const listeners = new Set<() => void>();

const now = () => Math.floor(Date.now() / 1000);

/** Read either format into a change map; ids of the old array count as saved long ago. */
export function parseFavorites(raw: string | null | undefined): Changes {
  try {
    const v: unknown = JSON.parse(raw || "null");
    const out: Changes = {};
    if (Array.isArray(v)) {
      const list = v.filter((x): x is string => typeof x === "string").slice(0, MAX);
      // Keep the old order (newest first) with tiny "saved at" values, so any
      // real removal recorded elsewhere wins over them.
      list.forEach((id, i) => {
        if (!(id in out)) out[id] = list.length - i;
      });
    } else if (v && typeof v === "object") {
      for (const [id, t] of Object.entries(v as Record<string, unknown>)) {
        if (typeof t === "number" && Number.isFinite(t) && t !== 0 && id.length <= 128)
          out[id] = Math.trunc(t);
      }
    }
    return out;
  } catch {
    return {};
  }
}

/** Newer change wins per id; on a tie the removal wins. Prunes old tombstones. */
export function mergeFavorites(...maps: Changes[]): Changes {
  const merged: Changes = {};
  for (const m of maps) {
    for (const [id, t] of Object.entries(m)) {
      const cur = merged[id];
      if (
        cur === undefined ||
        Math.abs(t) > Math.abs(cur) ||
        (Math.abs(t) === Math.abs(cur) && t < 0)
      )
        merged[id] = t;
    }
  }
  const entries = Object.entries(merged).sort((a, b) => Math.abs(b[1]) - Math.abs(a[1]));
  const cutoff = now() - TOMBSTONE_TTL;
  const out: Changes = {};
  let live = 0;
  let dead = 0;
  for (const [id, t] of entries) {
    if (t > 0 ? live++ < MAX : -t > cutoff && dead++ < MAX_TOMBSTONES) out[id] = t;
  }
  return out;
}

/** Saved ids, newest first. */
export function liveFavorites(m: Changes): string[] {
  return Object.entries(m)
    .filter(([, t]) => t > 0)
    .sort((a, b) => b[1] - a[1])
    .map(([id]) => id);
}

/** Split the map into CloudStorage-sized JSON chunks (newest changes first). */
export function chunkFavorites(m: Changes): string[] {
  const chunks: string[] = [];
  let cur: Changes = {};
  let size = 2;
  for (const [id, t] of Object.entries(m).sort((a, b) => Math.abs(b[1]) - Math.abs(a[1]))) {
    const len = JSON.stringify(id).length + String(t).length + 2;
    if (size + len > CLOUD_CHUNK) {
      chunks.push(JSON.stringify(cur));
      if (chunks.length === CLOUD_KEYS.length) return chunks;
      cur = {};
      size = 2;
    }
    cur[id] = t;
    size += len;
  }
  chunks.push(JSON.stringify(cur));
  return chunks;
}

function cloud() {
  const w = tg();
  return w?.CloudStorage && w.isVersionAtLeast?.("6.9") ? w.CloudStorage : null;
}

function emit() {
  for (const l of listeners) l();
}

function persist() {
  try {
    localStorage.setItem(KEY, JSON.stringify(changes));
    localStorage.setItem(LEGACY_KEY, JSON.stringify(ids));
  } catch {
    /* private mode */
  }
  // Until the cloud copy has been read and merged, writing it would erase
  // changes made on other devices.
  const store = cloudLoaded ? cloud() : null;
  if (!store) return;
  const chunks = chunkFavorites(changes);
  CLOUD_KEYS.forEach((key, i) => {
    try {
      store.setItem(key, chunks[i] ?? "{}");
    } catch {
      /* older client */
    }
  });
}

function apply(next: Changes) {
  const before = ids;
  changes = next;
  ids = liveFavorites(next);
  return before.length !== ids.length || before.some((id, i) => ids[i] !== id);
}

function readCloud(store: NonNullable<ReturnType<typeof cloud>>, done: (raw: string[]) => void) {
  if (store.getItems) {
    store.getItems(CLOUD_KEYS, (err, values) => {
      done(err || !values ? [] : CLOUD_KEYS.map((k) => values[k] ?? ""));
    });
    return;
  }
  const out: string[] = [];
  const next = (i: number) => {
    if (i === CLOUD_KEYS.length) return done(out);
    store.getItem(CLOUD_KEYS[i], (err, value) => {
      if (!err && value) out.push(value);
      next(i + 1);
    });
  };
  next(0);
}

function load() {
  if (loaded || typeof window === "undefined") return;
  loaded = true;
  try {
    const v2 = localStorage.getItem(KEY);
    apply(mergeFavorites(parseFavorites(v2 ?? localStorage.getItem(LEGACY_KEY))));
  } catch {
    apply({});
  }
  const store = cloud();
  if (!store) return;
  try {
    readCloud(store, (raws) => {
      cloudLoaded = true;
      const changed = apply(mergeFavorites(changes, ...raws.map(parseFavorites)));
      persist();
      if (changed) {
        emit();
        syncFavorites(ids);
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
  // Strictly newer than any change already recorded for this id, even if the
  // device clock is behind the one that recorded it.
  const t = Math.max(now(), Math.abs(changes[id] ?? 0) + 1);
  apply(mergeFavorites({ ...changes, [id]: ids.includes(id) ? -t : t }));
  persist();
  emit();
  syncFavorites(ids, serverMerged);
}

/**
 * Merge the list saved on the guest's client card (from the Mini App or another
 * device) into this browser's. A card id this device never touched comes in as
 * "saved long ago", so a removal recorded here still wins. If this device holds
 * saves the card lacks, the union goes back to the card.
 */
export function adoptServerFavorites(serverIds: readonly string[]) {
  load();
  const add: Changes = {};
  serverIds.forEach((id, i) => {
    if (!(id in changes)) add[id] = serverIds.length - i;
  });
  const first = !serverMerged;
  serverMerged = true;
  if (Object.keys(add).length && apply(mergeFavorites(changes, add))) {
    persist();
    emit();
  }
  if (first && ids.some((id) => !serverIds.includes(id))) syncFavorites(ids, true);
}

/** This device recorded the profile as removed (so a stale server copy must not show it). */
export function favoriteRemoved(id: string): boolean {
  load();
  return (changes[id] ?? 0) < 0;
}

/** Remove every saved profile while preserving synced tombstones on other devices. */
export function clearFavorites() {
  load();
  if (ids.length === 0) return;
  const timestamp = Math.max(now(), ...ids.map((id) => Math.abs(changes[id] ?? 0)));
  const next = { ...changes };
  ids.forEach((id, index) => {
    next[id] = -(timestamp + index + 1);
  });
  apply(mergeFavorites(next));
  persist();
  emit();
  syncFavorites(ids, serverMerged);
}

/** The saved profile ids (newest first) and helpers. Empty during SSR. */
export function useFavorites() {
  const list = useSyncExternalStore(subscribe, snapshot, serverSnapshot);
  const has = useCallback((id: string) => list.includes(id), [list]);
  return { ids: list, has, toggle: toggleFavorite, clear: clearFavorites };
}
