import { useQuery } from "@tanstack/react-query";
import { appChatList } from "@/lib/model-chat.server";
import { useChatAuth } from "@/lib/use-chat-auth";
import { getManagerChatSummary } from "@/lib/manager-chat.server";

/** Lightweight shared inbox data; no history fetch and no read side effects. */
export function useManagerChatSummary() {
  const { initData, ready } = useChatAuth();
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
  const manager = useManagerChatSummary();
  const { data } = useQuery({
    queryKey: ["app-chats"],
    queryFn: () => appChatList({ data: { initData } }),
    enabled: ready,
    refetchInterval: 10_000,
    refetchIntervalInBackground: false,
  });
  return (
    (data?.chats.reduce((n, c) => n + c.unread, 0) ?? 0) +
    (manager.data?.signedIn ? manager.data.unread : 0)
  );
}
