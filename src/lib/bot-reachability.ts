// Telegram's answers that mean «this person cannot get our messages»: they
// stopped (blocked) the bot, deleted the account, or the chat does not exist
// for the bot. Shared by the grammY transformer and the plain Bot API sends on
// the server, so both mark the guest the same way.

export function isUnreachableDescription(code: number | undefined, description = ""): boolean {
  if (code === 403) return /blocked by the user|user is deactivated/i.test(description);
  if (code === 400) return /chat not found|user not found/i.test(description);
  return false;
}
