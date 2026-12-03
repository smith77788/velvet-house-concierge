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
