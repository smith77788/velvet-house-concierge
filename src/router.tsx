import { QueryClient } from "@tanstack/react-query";
import { createRouter } from "@tanstack/react-router";
import { routeTree } from "./routeTree.gen";
import { cspNonce } from "./lib/csp";
import { loadLocale } from "./lib/locales/load";
import { localeFromSearch } from "./lib/site";

export const getRouter = () => {
  const queryClient = new QueryClient();

  const router = createRouter({
    routeTree,
    context: { queryClient },
    scrollRestoration: true,
    // Soft cross-fade between pages (View Transitions API; no-op where unsupported).
    defaultViewTransition: true,
    defaultPreload: "intent",
    defaultPreloadStaleTime: 0,
    // Per-response CSP nonce for the router's inline hydration scripts.
    ssr: { nonce: cspNonce() },
    // Client only, awaited before React hydrates: fetch the dictionary chunk of
    // the URL language so the first client render matches the server HTML.
    hydrate: () =>
      loadLocale(
        localeFromSearch(Object.fromEntries(new URLSearchParams(window.location.search))),
      ),
  });

  return router;
};
