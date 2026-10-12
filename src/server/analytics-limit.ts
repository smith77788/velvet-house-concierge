import { fixedWindowLimiter } from "./rate-limit";

// Server-only: kept out of src/lib/analytics.server.ts so the client bundle
// (which imports that module for the RPC stubs) never pulls in src/server/**.
export const MAX_TRACKED_EVENT_KEYS = 10_000;
export const allowEvent = fixedWindowLimiter({
  windowMs: 10 * 60 * 1000,
  max: 120,
  maxKeys: MAX_TRACKED_EVENT_KEYS,
});
