// Separate server secrets, so one leak does not open everything.
//
// - SESSION_SECRET signs website sessions (the vh_client cookie).
// - DATA_KEY encrypts secrets stored in the database (mirror-bot tokens).
// - BOT_TOKEN is only Telegram's access to the bot (and, by Telegram's own
//   rules, the key that checks Mini App and Login Widget signatures).
//
// Migration without logging anyone out or losing data: until SESSION_SECRET /
// DATA_KEY are set, BOT_TOKEN keeps playing their role exactly as before. Once
// they are set, new cookies and new encryptions use them, while cookies and
// rows made with BOT_TOKEN are still accepted/decrypted (cookies expire within
// 30 days; mirror tokens are re-encrypted with DATA_KEY the next time they
// are read). There is no secret written in the code any more.

const env = (name: string): string | undefined => process.env[name]?.trim() || undefined;

/** The secret that signs new website sessions. */
export function sessionSigningSecret(): string | undefined {
  return env("SESSION_SECRET") ?? env("BOT_TOKEN");
}

/** Every secret a website session may have been signed with, newest first. */
export function sessionVerifySecrets(): string[] {
  return [...new Set([env("SESSION_SECRET"), env("BOT_TOKEN")].filter((s): s is string => !!s))];
}

/** The key for new encryptions of data at rest. */
export function dataKey(): string | undefined {
  return env("DATA_KEY") ?? env("BOT_TOKEN");
}

/** Every key stored data may have been encrypted with, newest first. */
export function dataKeysForDecrypt(): string[] {
  return [...new Set([env("DATA_KEY"), env("BOT_TOKEN")].filter((s): s is string => !!s))];
}
