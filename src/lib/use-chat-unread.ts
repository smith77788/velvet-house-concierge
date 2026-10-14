import { useQuery } from "@tanstack/react-query";
import { appChatList } from "@/lib/model-chat.server";
import { useChatAuth } from "@/lib/use-chat-auth";

/** Unread messages across the person's chats with models (0 when signed out). */
export function useChatUnread(): number {
  const { initData, ready } = useChatAuth();
  const { data } = useQuery({
    queryKey: ["app-chats"],
    queryFn: () => appChatList({ data: { initData } }),
    enabled: ready,
    refetchInterval: 30_000,
    refetchIntervalInBackground: false,
  });
  return data?.chats.reduce((n, c) => n + c.unread, 0) ?? 0;
}
