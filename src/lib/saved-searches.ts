import { useSyncExternalStore } from "react";

const KEY = "vh:saved-searches";
const MAX = 12;

export type SavedSearchFilters = {
  search: string;
  city: string;
  language: string;
  availability: string;
  travel: boolean;
};

export type SavedSearch = SavedSearchFilters & {
  id: string;
  label: string;
  savedAt: number;
};

const EMPTY: SavedSearch[] = [];
let searches: SavedSearch[] = EMPTY;
let loaded = false;
const listeners = new Set<() => void>();

function parse(raw: string | null): SavedSearch[] {
  try {
    const value = JSON.parse(raw ?? "[]");
    if (!Array.isArray(value)) return [];
    return value
      .filter((item): item is SavedSearch => {
        if (!item || typeof item !== "object") return false;
        const candidate = item as Partial<SavedSearch>;
        return (
          typeof candidate.id === "string" &&
          typeof candidate.label === "string" &&
          typeof candidate.savedAt === "number" &&
          typeof candidate.search === "string" &&
          typeof candidate.city === "string" &&
          typeof candidate.language === "string" &&
          typeof candidate.availability === "string" &&
          typeof candidate.travel === "boolean"
        );
      })
      .slice(0, MAX);
  } catch {
    return [];
  }
}

function load() {
  if (loaded || typeof window === "undefined") return;
  loaded = true;
  try {
    searches = parse(localStorage.getItem(KEY));
  } catch {
    searches = [];
  }
}

function emit() {
  for (const listener of listeners) listener();
}

function persist() {
  try {
    localStorage.setItem(KEY, JSON.stringify(searches));
  } catch {
    /* private mode or storage disabled */
  }
}

function subscribe(listener: () => void) {
  load();
  listeners.add(listener);
  return () => listeners.delete(listener);
}

const snapshot = () => searches;
const serverSnapshot = () => EMPTY;

export function useSavedSearches() {
  const list = useSyncExternalStore(subscribe, snapshot, serverSnapshot);
  return { searches: list };
}

export function saveSearch(filters: SavedSearchFilters, label: string): SavedSearch {
  load();
  const now = Date.now();
  const saved: SavedSearch = {
    ...filters,
    id: `${now}-${Math.random().toString(36).slice(2, 8)}`,
    label,
    savedAt: now,
  };
  const duplicate = searches.find(
    (item) =>
      item.search === filters.search &&
      item.city === filters.city &&
      item.language === filters.language &&
      item.availability === filters.availability &&
      item.travel === filters.travel,
  );
  searches = [saved, ...searches.filter((item) => item.id !== duplicate?.id)].slice(0, MAX);
  persist();
  emit();
  return saved;
}

export function removeSearch(id: string) {
  load();
  searches = searches.filter((item) => item.id !== id);
  persist();
  emit();
}
