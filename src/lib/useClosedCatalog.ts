import { useQuery } from "@tanstack/react-query";
import { fetchClosedCatalog, type ClosedCatalog } from "./club.server";
import { useCatalog } from "./useCatalog";
import { waitForInitData } from "./telegram";
import type { ProfileRow } from "./profiles";

/** The closed catalogue for the signed-in Telegram user (empty without access). */
export function useClosedCatalog(): {
  data: ClosedCatalog | undefined;
  isLoading: boolean;
  refetch: () => Promise<unknown>;
} {
  const { data, isLoading, refetch } = useQuery({
    queryKey: ["closed-catalog"],
    queryFn: async () => fetchClosedCatalog({ data: { initData: await waitForInitData(5000) } }),
    staleTime: 5 * 60_000,
    // Never rendered on the server: closed profiles must not end up in SSR HTML.
    enabled: typeof window !== "undefined",
  });
  return { data, isLoading, refetch };
}

/**
 * Public catalogue plus the closed profiles this user has access to. Used where a single
 * profile is looked up by id (profile page, booking), never for public lists.
 */
export function useCatalogWithClosed(): { profiles: ProfileRow[]; isLoading: boolean } {
  const pub = useCatalog();
  const closed = useClosedCatalog();
  const extra = closed.data?.profiles ?? [];
  return {
    profiles: extra.length ? [...pub.profiles, ...extra] : pub.profiles,
    isLoading: pub.isLoading || closed.isLoading,
  };
}
