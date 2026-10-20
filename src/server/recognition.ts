import { dbAvailable, sql } from "./db";
import {
  addEvent,
  ensureCrmSchema,
  mergeClients,
  normPhone,
  normUsername,
  upsertTelegramClient,
  type ClientStatus,
  type TgProfile,
} from "./crm";

// Recognising people from the agency's own client base when they come to the
// bot themselves. The base (phones, @usernames imported into the CRM) is never
// used to write to anyone first: a bot can't, and a message to people who did
// not ask would break Telegram's rules and the law on advertising. Instead,
// when such a person arrives on their own (a friend's link, a pass, a gift,
// the website), their Telegram account is joined to the card they already
// have, so the status, history and manager carry on.
//
// Two ways, each with proof that it is the same person:
// • Phone: the guest shares their own number with Telegram's contact button
//   (Telegram vouches for it). Exactly one card without Telegram must hold it.
// • @username: the arriving account's username matches a card without
//   Telegram. A username can change hands, so nothing is joined on its own:
//   managers get a card with a button and decide.

// Personal invitation links for the base live in base-return.ts («Возврат из базы»).

/** A status worth greeting with: "regular" and "vip". Others stay unspoken. */
export function greetStatus(status: ClientStatus): "regular" | "vip" | null {
  return status === "regular" || status === "vip" ? status : null;
}

export type Recognized = {
  clientId: string;
  displayName: string;
  status: ClientStatus;
  manager: string;
};

let _ready: Promise<void> | null = null;

export function ensureRecognitionSchema(): Promise<void> {
  _ready ??= (async () => {
    await ensureCrmSchema();
    // Username matches already shown to managers: one card per pair, ever.
    await sql()`
      CREATE TABLE IF NOT EXISTS recognition_offers (
        tg_user_id BIGINT NOT NULL,
        client_id UUID NOT NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        PRIMARY KEY (tg_user_id, client_id)
      )
    `;
  })().catch((e) => {
    _ready = null;
    throw e;
  });
  return _ready;
}

/** Cards without Telegram that hold this phone. */
async function importedByPhone(phone: string): Promise<string[]> {
  const rows = await sql()<{ id: string }[]>`
    SELECT id FROM clients WHERE tg_user_id IS NULL AND ${phone} = ANY(phones) LIMIT 2`;
  return rows.map((r) => r.id);
}

/** Join the arriving Telegram account to an imported card and log how. */
async function joinCard(tg: TgProfile, cardId: string, how: string): Promise<Recognized | null> {
  const s = sql();
  const [card] = await s<{ tg_user_id: string | null }[]>`
    SELECT tg_user_id FROM clients WHERE id = ${cardId}`;
  if (!card) return null;
  if (card.tg_user_id && Number(card.tg_user_id) !== tg.id) return null;
  if (!card.tg_user_id) {
    const own = await upsertTelegramClient(tg, "бот");
    if (own !== cardId) await mergeClients(cardId, own, "бот: узнавание");
  }
  await addEvent(cardId, "recognized", `Вернулся в бот, узнан: ${how}`);
  const [r] = await s<{ display_name: string; status: ClientStatus; manager: string }[]>`
    SELECT display_name, status, manager FROM clients WHERE id = ${cardId}`;
  return r
    ? { clientId: cardId, displayName: r.display_name, status: r.status, manager: r.manager }
    : null;
}

export type PhoneOutcome =
  | { kind: "linked"; card: Recognized }
  | { kind: "already" }
  | { kind: "none" }
  | { kind: "ambiguous" };

/**
 * The guest shared their own number. Joins the one card without Telegram that
 * holds it. Nothing is stored when there is no match.
 */
export async function recognizeByPhone(tg: TgProfile, rawPhone: string): Promise<PhoneOutcome> {
  if (!dbAvailable()) return { kind: "none" };
  await ensureRecognitionSchema();
  const phone = normPhone(rawPhone);
  if (!phone) return { kind: "none" };
  const [own] = await sql()<{ id: string }[]>`
    SELECT id FROM clients WHERE tg_user_id = ${tg.id} AND ${phone} = ANY(phones)`;
  if (own) return { kind: "already" };
  const ids = await importedByPhone(phone);
  if (ids.length > 1) return { kind: "ambiguous" };
  if (!ids.length) return { kind: "none" };
  const card = await joinCard(tg, ids[0], "номер, подтверждённый в Telegram");
  return card ? { kind: "linked", card } : { kind: "none" };
}

export type UsernameMatch = {
  clientId: string;
  displayName: string;
  status: ClientStatus;
  manager: string;
};

/**
 * A card without Telegram with the arriving account's @username, not shown to
 * managers before for this account. Exactly one match, or null.
 */
export async function usernameMatch(tg: TgProfile): Promise<UsernameMatch | null> {
  const username = normUsername(tg.username);
  if (!username || !dbAvailable()) return null;
  await ensureRecognitionSchema();
  const s = sql();
  const rows = await s<UsernameMatch[]>`
    SELECT id AS "clientId", display_name AS "displayName", status, manager
    FROM clients WHERE tg_user_id IS NULL AND lower(tg_username) = ${username} LIMIT 2`;
  if (rows.length !== 1) return null;
  const [fresh] = await s<{ client_id: string }[]>`
    INSERT INTO recognition_offers (tg_user_id, client_id) VALUES (${tg.id}, ${rows[0].clientId})
    ON CONFLICT DO NOTHING RETURNING client_id`;
  return fresh ? rows[0] : null;
}

/** A manager confirmed a username match: join the account to the card. */
export async function confirmUsernameMatch(
  clientId: string,
  tgUserId: number,
  actor: string,
): Promise<Recognized | null> {
  await ensureRecognitionSchema();
  const s = sql();
  const [own] = await s<{ id: string; tg_username: string | null }[]>`
    SELECT id, tg_username FROM clients WHERE tg_user_id = ${tgUserId}`;
  if (!own) return null;
  const card = await joinCard(
    { id: tgUserId, username: own.tg_username ?? undefined },
    clientId,
    `совпал @username, подтвердил ${actor}`,
  );
  return card;
}
