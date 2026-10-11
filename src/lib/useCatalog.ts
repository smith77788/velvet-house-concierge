import { useQuery } from "@tanstack/react-query";
import {
  fetchCatalog,
  fetchSettings,
  fetchSiteContent,
  type PublicSettings,
} from "./catalog.server";
import { DEFAULT_CONTENT, type SiteContent } from "./site-content";
import type { ProfileRow } from "./profiles";

export function useCatalog(): { profiles: ProfileRow[]; isLoading: boolean } {
  const { data, isLoading } = useQuery({
    queryKey: ["catalog"],
    queryFn: () => fetchCatalog(),
    staleTime: 60_000,
  });
  return { profiles: data ?? [], isLoading };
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
