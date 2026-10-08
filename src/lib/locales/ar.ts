import type { DictKey } from "./ru";

// Arabic dictionary — scaffold only (RTL-ready). Intentionally empty: copy must
// come from a professional translator, never be machine-invented. Missing keys
// fall back to English, then Russian (see LOCALE_REGISTRY.ar.fallback).
// The locale is disabled in src/lib/site.ts until this file is translated.
export const ar: Partial<Record<DictKey, string>> = {};
