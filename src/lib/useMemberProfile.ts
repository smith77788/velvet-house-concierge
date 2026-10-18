import { useEffect } from "react";
import { useQuery } from "@tanstack/react-query";
import { adoptServerFavorites } from "./favorites";
import { meGet, type MeState } from "./me.server";
import { getInitData, tg, waitForInitData } from "./telegram";

/** Client's own profile, used only for first-party catalogue personalization. */
export function useMemberProfile() {
  const q = useQuery<MeState>({
    queryKey: ["member-profile"],
    queryFn: async () =>
      meGet({
        data: {
          // A normal website session can be read immediately. Telegram's SDK
          // may populate signed initData just after React mounts.
          initData: tg() ? await waitForInitData(2500) : getInitData(),
        },
      }),
    staleTime: 30_000,
    retry: 1,
  });
  // Favourites saved on another device (the Mini App, another browser) show here too.
  const serverFavorites = q.data?.signedIn ? q.data.client.favorites : null;
  useEffect(() => {
    if (serverFavorites) adoptServerFavorites(serverFavorites);
  }, [serverFavorites]);
  return q;
}
