// One status per person for the client list and the export: can the agency
// reach them through the bot right now?
//  • «Забанен»: the agency closed access (card status «Чёрный список»).
//  • «Заблокировал бота»: Telegram refuses our messages (403 / deleted account).
//  • «Активен»: opened the bot and still receives its messages.
//  • «Не запускал бота»: came from the website or the app only.
// The four are mutually exclusive (a ban wins), so an export per status adds
// up to the whole base.

export const CLIENT_ACCESS = ["active", "banned", "bot_blocked", "never"] as const;
export type ClientAccess = (typeof CLIENT_ACCESS)[number];

export const ACCESS_LABEL: Record<ClientAccess, string> = {
  active: "Активен",
  banned: "Забанен",
  bot_blocked: "Заблокировал бота",
  never: "Не запускал бота",
};

export const ACCESS_ICON: Record<ClientAccess, string> = {
  active: "●",
  banned: "⛔",
  bot_blocked: "🚫",
  never: "○",
};

export function clientAccess(c: {
  status?: string | null;
  bot_started_at?: string | Date | null;
  bot_blocked_at?: string | Date | null;
}): ClientAccess {
  if (c.status === "blocked") return "banned";
  if (c.bot_blocked_at) return "bot_blocked";
  if (c.bot_started_at) return "active";
  return "never";
}

// Operator-facing view only. Never use these labels to authorize delivery.
export const OPERATOR_CLIENT_ACCESS = [
  ...CLIENT_ACCESS,
  "unconfirmed",
  "deactivated",
  "chat_not_found",
] as const;
export type OperatorClientAccess = (typeof OPERATOR_CLIENT_ACCESS)[number];
export type PrimaryBotEvidence =
  "active" | "blocked" | "chat_not_found" | "deactivated" | "agency_banned" | "no_link" | "unknown";

export const OPERATOR_ACCESS_LABEL: Record<OperatorClientAccess, string> = {
  ...ACCESS_LABEL,
  active: "Связь подтверждалась",
  never: "Нет привязки Telegram",
  unconfirmed: "Связь не подтверждена",
  deactivated: "Аккаунт деактивирован",
  chat_not_found: "Чат недоступен",
};

export const OPERATOR_ACCESS_ICON: Record<OperatorClientAccess, string> = {
  ...ACCESS_ICON,
  unconfirmed: "○",
  deactivated: "–",
  chat_not_found: "–",
};

export const ACCESS_BY_EVIDENCE: Record<PrimaryBotEvidence, OperatorClientAccess> = {
  active: "active",
  blocked: "bot_blocked",
  chat_not_found: "chat_not_found",
  deactivated: "deactivated",
  agency_banned: "banned",
  no_link: "never",
  unknown: "unconfirmed",
};
