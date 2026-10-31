/**
 * The bot's numeric id: the public part of BOT_TOKEN before ":" (the same
 * number Telegram puts in the bot's sign-in links). The secret after ":" never
 * leaves the server. The website sign-in popup needs it.
 */
export function publicBotId(token = process.env.BOT_TOKEN): number | null {
  const m = /^(\d{5,}):/.exec(token ?? "");
  return m ? Number(m[1]) : null;
}
