import { useQuery } from "@tanstack/react-query";
import { useRouterState } from "@tanstack/react-router";
import {
  fetchCatalog,
  fetchServiceCatalog,
  fetchSettings,
  fetchSiteContent,
  type PublicSettings,
} from "./catalog.server";
import { DEFAULT_CONTENT, type SiteContent } from "./site-content";
import type { ProfileRow } from "./profiles";

/** The public catalogue query, shared by route loaders and components. */
export const catalogQuery = {
  queryKey: ["catalog"],
  queryFn: () => fetchCatalog(),
  staleTime: 60_000,
};

/** The agency's enabled service formats: the default for every profile without its own. */
export const serviceCatalogQuery = {
  queryKey: ["service-catalog"],
  queryFn: () => fetchServiceCatalog(),
  staleTime: 60_000,
};

export function useCatalog(): {
  profiles: ProfileRow[];
  isLoading: boolean;
  isError: boolean;
  refetch: () => Promise<unknown>;
} {
  // The root route loader fetches the catalogue during SSR, so pages render
  // real profiles in the HTML (search engines, link previews, first paint)
  // and the client hydrates with the same data instead of a skeleton.
  const preloaded = useRouterState({
    select: (s) => (s.matches[0]?.loaderData as { catalog?: ProfileRow[] } | undefined)?.catalog,
  });
  const { data, isLoading, isError, refetch } = useQuery({
    ...catalogQuery,
    initialData: preloaded,
  });
  return { profiles: data ?? [], isLoading: isLoading && !data, isError, refetch };
}

export function useSettings(): PublicSettings | undefined {
  const { data } = useQuery({
    queryKey: ["settings"],
    queryFn: () => fetchSettings(),
    staleTime: 60_000,
  });
  return data;
}

export function useSiteContent(): SiteContent {
  const { data } = useQuery({
    queryKey: ["site-content"],
    queryFn: () => fetchSiteContent(),
    staleTime: 60_000,
  });
  return data ?? DEFAULT_CONTENT;
}
