import { escapeHtml } from "./inquiry";

/**
 * The source contract for channel imports.
 *
 * This is deliberately independent from the canonical profile and storage
 * layer. Architecture can persist the whole value, or project it onto legacy
 * source_chat_id/source_message_id columns without losing the album details.
 */
export type ChannelSourceProvenance = {
  chatId: number;
  messageIds: number[];
  primaryMessageId: number;
  albumId: string | null;
  title: string | null;
  username: string | null;
};

export type ChannelSourceMessage = {
  message_id: number;
  media_group_id?: string | null;
  forward_origin?: {
    type: string;
    chat?: { id: number; title?: string; username?: string };
    message_id?: number;
  } | null;
};

function channelOrigin(m: ChannelSourceMessage) {
  const origin = m.forward_origin;
  return origin?.type === "channel" && origin.chat && typeof origin.message_id === "number"
    ? origin
    : null;
}

/** Extract all channel-origin message ids from a single message or album. */
export function channelSourceProvenance(
  messages: readonly ChannelSourceMessage[],
): ChannelSourceProvenance | null {
  const origins = messages.map(channelOrigin).filter((origin) => origin !== null);
  if (!origins.length) return null;

  const first = origins[0];
  const messageIds = [...new Set(origins.map((origin) => origin.message_id))].sort((a, b) => a - b);
  return {
    chatId: first.chat.id,
    messageIds,
    primaryMessageId: messageIds[0],
    albumId: messages.find((m) => m.media_group_id)?.media_group_id ?? null,
    title: first.chat.title ?? null,
    username: first.chat.username ?? null,
  };
}

/** Stable identity used by callers to make repeated deliveries idempotent. */
export function channelSourceKey(
  source: Pick<ChannelSourceProvenance, "chatId" | "messageIds" | "albumId">,
): string {
  const event = source.albumId ?? source.messageIds.join(",");
  return `${source.chatId}:${event}`;
}

/**
 * Merge a later delivery of the same source event without changing its
 * identity. A different event replaces the previous source; a missing source
 * never erases provenance during a canonical profile update.
 */
export function updateChannelSource(
  current: ChannelSourceProvenance | null | undefined,
  incoming: ChannelSourceProvenance | null | undefined,
): ChannelSourceProvenance | null {
  if (!incoming) return current ?? null;
  if (!current || channelSourceKey(current) !== channelSourceKey(incoming)) return incoming;
  const messageIds = [...new Set([...current.messageIds, ...incoming.messageIds])].sort(
    (a, b) => a - b,
  );
  return {
    ...current,
    messageIds,
    primaryMessageId: messageIds[0],
    title: incoming.title ?? current.title,
    username: incoming.username ?? current.username,
  };
}

/**
 * Short operator-facing label. It contains identifiers only, never source
 * captions or media content, and is safe to interpolate into Telegram HTML.
 */
export function channelSourceLabel(source: ChannelSourceProvenance | null | undefined): string {
  if (!source) return "Источник: —";
  const chat = source.username ? `@${source.username.replace(/^@/, "")}` : String(source.chatId);
  const album = source.albumId ? ` · альбом ${source.albumId}` : "";
  const messages = source.messageIds.join(", ");
  return `Источник: ${escapeHtml(chat)}${album ? ` · ${escapeHtml(album)}` : ""} · сообщения ${escapeHtml(messages)}`;
}
