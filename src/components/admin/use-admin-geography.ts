import { useQuery } from "@tanstack/react-query";
import { applyGeography } from "@/lib/cities";
import { adminGetGeography } from "@/lib/geography.server";
import { getInitData } from "@/lib/telegram";

/** Admin geography query; also merges the result into this page's CITIES. */
export function useAdminGeography() {
  return useQuery({
    queryKey: ["admin-geo"],
    queryFn: async () => {
      const r = await adminGetGeography({ data: { initData: getInitData() } });
      applyGeography(r.extra);
      return r;
    },
    staleTime: 30_000,
  });
}
