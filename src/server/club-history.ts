import { dbAvailable } from "./db";
import { addEvent, upsertTelegramClient, type TgProfile } from "./crm";

/**
 * Write a closed-catalogue payment step into the guest's history in the client
 * base. Best effort: a failure here never breaks the payment flow.
 */
export async function logClubHistory(
  user: TgProfile,
  kind: string,
  summary: string,
  actor: string | null = null,
): Promise<void> {
  if (!dbAvailable()) return;
  try {
    const clientId = await upsertTelegramClient(user, "закрытый каталог");
    await addEvent(clientId, kind, summary, actor);
  } catch (e) {
    console.error("[club] client history not written:", e);
  }
}
