import { dbAvailable, sql } from "../db";
import { stopWelcome } from "../welcome";
import { audit, findClientIdByTg } from "../crm";
import { recordNewsConsent } from "./consent";

// "Just stop the messages" instead of erasing everything: the guest keeps
// their profile and requests (and stays a client to welcome back), while
// news, offers and the welcome series stop. Request updates still come.

export async function muteClient(tgUserId: number): Promise<void> {
  if (!dbAvailable()) return;
  const id = await findClientIdByTg(tgUserId);
  await stopWelcome(tgUserId).catch((e) => console.error("[marketing] mute welcome:", e));
  if (!id) return;
  await sql()`UPDATE clients SET notify_news = false, updated_at = now() WHERE id = ${id}`;
  await recordNewsConsent(id, false, tgUserId);
  await audit({ id: tgUserId }, "client_mute", `tg ${tgUserId}: только отписка, данные сохранены`);
}
