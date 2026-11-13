import { useEffect, useState } from "react";

// Which profiles this guest has opened, newest first, kept only in this
// browser (localStorage) — it never leaves the device and feeds the private
// "Для вас" recommendations. Capped, and every read/write is guarded so a
// private window, blocked storage, or SSR simply yields an empty list.

const KEY = "vh:recent:v1";
const MAX = 40;
const EVENT = "vh:recent-change";

function read(): string[] {
  try {
    const raw = typeof localStorage === "undefined" ? null : localStorage.getItem(KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === "string") : [];
  } catch {
    return [];
  }
}

function write(ids: string[]): void {
  try {
    if (typeof localStorage === "undefined") return;
    localStorage.setItem(KEY, JSON.stringify(ids.slice(0, MAX)));
    window.dispatchEvent(new Event(EVENT));
  } catch {
    /* storage blocked: the list just stays empty */
  }
}

/** The ids this guest opened, most recent first. */
export function recentlyViewed(): string[] {
  return read();
}

/** Record that a profile was opened: move it to the front, cap the list. */
export function markViewed(id: string): void {
  if (!id) return;
  const next = [id, ...read().filter((x) => x !== id)].slice(0, MAX);
  write(next);
}

export function clearRecentlyViewed(): void {
  write([]);
}

/** Live view of the recently-opened ids for React, updated across tabs. */
export function useRecentlyViewed(): string[] {
  const [ids, setIds] = useState<string[]>([]);
  useEffect(() => {
    const sync = () => setIds(read());
    sync();
    window.addEventListener(EVENT, sync);
    window.addEventListener("storage", sync);
    return () => {
      window.removeEventListener(EVENT, sync);
      window.removeEventListener("storage", sync);
    };
  }, []);
  return ids;
}
