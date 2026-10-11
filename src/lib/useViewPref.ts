import { useEffect, useState } from "react";

/**
 * A layout choice remembered on this device (catalogue view, home grid/rail).
 * Starts on `fallback` so the server render and the first client render
 * agree, then switches to the saved value after mount.
 */
export function useViewPref<T extends string>(key: string, fallback: T, allowed: readonly T[]) {
  const [value, setValue] = useState<T>(fallback);
  useEffect(() => {
    try {
      const saved = localStorage.getItem(key);
      if (saved && (allowed as readonly string[]).includes(saved)) setValue(saved as T);
    } catch {
      /* storage blocked — keep the default */
    }
    // `allowed` is a module constant at every call site.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  const choose = (v: T) => {
    setValue(v);
    try {
      localStorage.setItem(key, v);
    } catch {
      /* storage blocked — the choice lasts for this visit */
    }
  };
  return [value, choose] as const;
}
