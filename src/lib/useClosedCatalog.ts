import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { fetchClosedCatalog, type ClosedCatalog } from "./club.server";
import { useCatalog } from "./useCatalog";
import { getInitData, waitForInitData } from "./telegram";
import type { ProfileRow } from "./profiles";

/** A cache partition only; the server still verifies the raw initData. */
export function telegramUserCacheKey(initData: string): string {
  try {
    const raw = new URLSearchParams(initData).get("user");
    const user = raw ? (JSON.parse(raw) as { id?: unknown }) : null;
    return user && Number.isSafeInteger(user.id) && Number(user.id) > 0
      ? `user:${user.id}`
      : "anonymous";
  } catch {
    return "anonymous";
  }
}

function useTelegramSession(): { initData: string; cacheKey: string; ready: boolean } {
  const initial = getInitData();
  const [session, setSession] = useState(() => ({
    initData: initial,
    cacheKey: telegramUserCacheKey(initial),
    ready: !!initial,
  }));

  useEffect(() => {
    if (session.ready) return;
    let alive = true;
    void waitForInitData(5000).then((initData) => {
      if (!alive) return;
      setSession({ initData, cacheKey: telegramUserCacheKey(initData), ready: true });
    });
    return () => {
      alive = false;
    };
  }, [session.ready]);

  return session;
}

/** The closed catalogue for the signed-in Telegram user (empty without access). */
export function useClosedCatalog(): {
  data: ClosedCatalog | undefined;
  isLoading: boolean;
  isError: boolean;
  refetch: () => Promise<unknown>;
} {
  const session = useTelegramSession();
  const { data, isLoading, isError, refetch } = useQuery({
    queryKey: ["closed-catalog", session.cacheKey],
    queryFn: async () => fetchClosedCatalog({ data: { initData: session.initData } }),
    staleTime: 60_000,
    // Never rendered on the server: closed profiles must not end up in SSR HTML.
    enabled: typeof window !== "undefined" && session.ready,
  });
  // Until the session is known the query is disabled, which TanStack reports
  // as "not loading": a closed profile would read as missing for that moment
  // ("not found", "unavailable") although it is about to arrive.
  return { data, isLoading: isLoading || !session.ready, isError, refetch };
}

/**
 * Public catalogue plus the closed profiles this user has access to. Used where a single
 * profile is looked up by id (profile page, booking), never for public lists.
 */
export function useCatalogWithClosed(): {
  profiles: ProfileRow[];
  isLoading: boolean;
  /** A catalogue failed to load: a missing profile may only be unreachable. */
  isError: boolean;
  refetch: () => Promise<unknown>;
} {
  const pub = useCatalog();
  const closed = useClosedCatalog();
  const extra = closed.data?.profiles ?? [];
  return {
    profiles: extra.length ? [...pub.profiles, ...extra] : pub.profiles,
    isLoading: pub.isLoading || closed.isLoading,
    isError: pub.isError || closed.isError,
    refetch: () => Promise.all([pub.refetch(), closed.refetch()]),
  };
}
