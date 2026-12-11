import { dbAvailable, sql } from "./db";
import { eraseClient, findClientIdByTg } from "./crm";
import { eraseClientChats } from "./model-chat";
import { eraseClientProofs } from "./live-proof";
import { forgetQuiet } from "./quiet";

/**
 * Per-guest tables keyed by the guest's Telegram id that hold nothing anyone
 * else needs once the guest asked to be erased: subscriptions, follow-ups,
 * loyalty, verification, memory, watches and personal settings.
 *
 * Deliberately kept: payments and paid access (accounting, and access the
 * guest paid for), the daily contact-reveal allowance (anti-abuse; it would
 * reset on every erase otherwise), and audit trails written by staff.
 */
export const GUEST_ERASE_TABLES = [
  "profile_alerts",
  "profile_alerts_sent",
  "form_followups",
  "welcome_series",
  "loyalty_members",
  "guest_verification",
  "guest_verification_audit",
  "concierge_memory_items",
  "concierge_memory_consents",
  "concierge_memory_audit",
  "client_availability_watches",
  "client_privacy",
  "bot_onboarding",
  "bot_chat_reachability",
  "vanish_settings",
  "quiet_settings",
  "recognition_offers",
  "agent_evenings",
  "evening_foresight",
  "guest_sign_packs",
  "guest_sign_memories",
] as const;

export type GuestEraseResult = {
  leads: number;
  chats: number;
  /** A CRM card or a request was there: worth telling the managers. */
  existed: boolean;
};

/**
 * Erase a guest at their own request, written to a manager and run from the
 * admin client card: the CRM card with its history, every request sent
 * under their Telegram id (also those never linked to a card), the chats with
 * models and their live proofs, and every per-guest table above. Reviews stay published but lose
 * the link to the person, and their name becomes «Гость».
 *
 * Tables are skipped when that feature's schema was never created.
 */
export async function eraseGuest(tgUserId: number): Promise<GuestEraseResult> {
  if (!dbAvailable()) return { leads: 0, chats: 0, existed: false };
  const clientId = await findClientIdByTg(tgUserId);
  let leads = clientId ? await eraseClient(clientId) : 0;
  const chats = await eraseClientChats(tgUserId);
  await eraseClientProofs(tgUserId);
  forgetQuiet(tgUserId);
  await sql().begin(async (tx) => {
    const present = await tx<{ name: string }[]>`
      SELECT c.relname AS name FROM pg_class c
      JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname = current_schema() AND c.relkind = 'r'
        AND c.relname IN ${tx([...GUEST_ERASE_TABLES, "leads", "reviews"])}`;
    const has = new Set(present.map((row) => row.name));
    if (has.has("leads")) {
      const orphans = await tx`DELETE FROM leads WHERE tg_user_id = ${tgUserId} RETURNING id`;
      leads += orphans.length;
    }
    if (has.has("reviews"))
      await tx`
        UPDATE reviews
        SET tg_user_id = NULL,
            author = CASE locale WHEN 'en' THEN 'Guest' WHEN 'ar' THEN 'ضيف' ELSE 'Гость' END
        WHERE tg_user_id = ${tgUserId}`;
    if (has.has("loyalty_members"))
      await tx`UPDATE loyalty_members SET referred_by = NULL WHERE referred_by = ${tgUserId}`;
    for (const table of GUEST_ERASE_TABLES) {
      if (has.has(table)) await tx`DELETE FROM ${tx(table)} WHERE tg_user_id = ${tgUserId}`;
    }
  });
  return { leads, chats, existed: !!clientId || leads > 0 };
}
