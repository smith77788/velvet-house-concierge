import { useQuery } from "@tanstack/react-query";
import { fetchCatalog, fetchSettings, type PublicSettings } from "./catalog.server";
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
