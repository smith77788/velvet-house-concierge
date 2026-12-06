import type { Api } from "grammy";

// Every bot this process runs (the main bot and each mirror), by numeric bot
// id. A guest has a private chat only with the bots they started, so a reply
// that the manager's bot cannot deliver («chat not found») can still reach the
// guest through the bot they actually talk to.

type Entry = { api: Api; username: () => string | undefined };
const holder = globalThis as typeof globalThis & { __velvetHouseBotApis?: Map<number, Entry> };
const apis = (holder.__velvetHouseBotApis ??= new Map());

export function registerBotApi(botId: number | null, api: Api, username: () => string | undefined) {
  if (botId) apis.set(botId, { api, username });
}

export function unregisterBotApi(botId: number) {
  apis.delete(botId);
}

export function botApiFor(botId: number): Entry | undefined {
  return apis.get(botId);
}
