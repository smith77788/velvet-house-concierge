import { useQuery } from "@tanstack/react-query";
import { appChatList } from "@/lib/model-chat.server";
import { useChatAuth } from "@/lib/use-chat-auth";
import { getManagerChatSummary } from "@/lib/manager-chat.server";

export const appChatListKey = (initData: string) => ["app-chats", initData] as const;

/** Lightweight shared inbox data; no history fetch and no read side effects. */
export function useManagerChatSummary({ initData, ready }: ReturnType<typeof useChatAuth>) {
  return useQuery({
    queryKey: ["manager-chat-summary", initData],
    queryFn: () => getManagerChatSummary({ data: { initData } }),
    enabled: ready,
    refetchInterval: 10_000,
    refetchIntervalInBackground: false,
    staleTime: 5_000,
  });
}

/** Includes support/manager messages as well as the other conversations. */
export function useChatUnread(): number {
  const { initData, ready } = useChatAuth();
  const manager = useManagerChatSummary({ initData, ready });
  const { data } = useQuery({
    queryKey: appChatListKey(initData),
    queryFn: () => appChatList({ data: { initData } }),
    enabled: ready,
    refetchInterval: 10_000,
    refetchIntervalInBackground: false,
  });
  if (!ready) return 0;
  return (
    (data?.signedIn ? data.chats.reduce((n, c) => n + c.unread, 0) : 0) +
    (manager.data?.signedIn ? manager.data.unread : 0)
  );
}
