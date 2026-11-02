import { dbAvailable, sql } from "./db";
import { escapeHtml } from "./html";
import { isBannedId } from "./telegram-auth";

// Risk signals on a new request card. The stop list holds a Telegram account,
// so a client who was rude to a model or did not show up only has to write
// from another account, or from the website, to look like a stranger. The
// contact they leave (phone, @username, e-mail) usually stays the same, and
// that is what this checks, together with a few patterns managers otherwise
// learn the hard way:
//  - the contact belongs to someone on the agency's stop list;
//  - the same contact has written from several Telegram accounts;
//  - a burst of requests from one person within a day;
//  - a guest who repeatedly vanished after earlier requests.
// Nothing is refused automatically: the manager sees the lines at the top of
// the card and decides. The guest is never told.

export type ContactKey = { kind: "phone" | "tg" | "email"; value: string };

const TG_USERNAME = /^[a-z][a-z0-9_]{4,31}$/;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/**
 * One comparable form of a contact: the last 10 digits of a phone, a lowercase
 * @username without the link, or a lowercase e-mail. Null when the text is
 * none of these (a name, "call me", too few digits).
 */
export function contactKey(
  method: string | null | undefined,
  contact: string | null | undefined,
): ContactKey | null {
  const raw = (contact ?? "").trim().toLowerCase();
  if (!raw) return null;
  if (EMAIL.test(raw)) return { kind: "email", value: raw };
  if (method === "telegram" || /^@|t\.me\/|telegram\.me\//.test(raw)) {
    const name = raw
      .replace(/^https?:\/\//, "")
      .replace(/^(?:t\.me|telegram\.me)\//, "")
      .replace(/^@/, "");
    if (TG_USERNAME.test(name)) return { kind: "tg", value: name };
  }
  const digits = raw.replace(/\D/g, "");
  if (digits.length >= 10 && digits.length <= 15)
    return { kind: "phone", value: digits.slice(-10) };
  return null;
}

export const sameContact = (a: ContactKey | null, b: ContactKey | null) =>
  !!a && !!b && a.kind === b.kind && a.value === b.value;

export type RiskFacts = {
  /** The contact belongs to another account on the stop list (its reason). */
  stoplisted: string | null;
  /** That listed account's Telegram ID, for the one-tap "list this one too". */
  stoplistedId?: number | null;
  /** Other Telegram accounts that left the same contact. */
  otherAccounts: number;
  /** Other requests from this person (account or contact) in the last 24 hours. */
  recentRequests: number;
  /** Earlier requests of this person closed as "client vanished". */
  vanished: number;
};

export const NO_RISK: RiskFacts = {
  stoplisted: null,
  otherAccounts: 0,
  recentRequests: 0,
  vanished: 0,
};

/** Requests in a day from which a burst is flagged (this one included). */
export const BURST_REQUESTS = 3;
/** Vanished-after-request count from which it is flagged. */
export const VANISHED_FLAG = 2;

/** The lines for the manager card, most serious first. Empty when nothing stands out. */
export function riskLines(f: RiskFacts): string[] {
  const out: string[] = [];
  if (f.stoplisted)
    out.push(
      `⛔️ <b>Контакт совпадает с клиентом из стоп-листа</b>: ${escapeHtml(f.stoplisted)}. ` +
        "Похоже, тот же человек пишет с другого аккаунта.",
    );
  if (f.otherAccounts > 0)
    out.push(
      `⚠️ Этот контакт уже оставляли с ${f.otherAccounts} ${plural(f.otherAccounts, "другого аккаунта", "других аккаунтов", "других аккаунтов")} Telegram.`,
    );
  if (f.recentRequests + 1 >= BURST_REQUESTS)
    out.push(`⚠️ ${f.recentRequests + 1}-я заявка от этого гостя за сутки.`);
  if (f.vanished >= VANISHED_FLAG)
    out.push(
      `⚠️ После прошлых заявок гость пропадал ${f.vanished} ${plural(f.vanished, "раз", "раза", "раз")}.`,
    );
  return out;
}

function plural(n: number, one: string, few: string, many: string): string {
  const d10 = n % 10;
  const d100 = n % 100;
  if (d10 === 1 && d100 !== 11) return one;
  if (d10 >= 2 && d10 <= 4 && (d100 < 12 || d100 > 14)) return few;
  return many;
}

/** The whole block for the top of the card (HTML), or null. */
export function riskBlock(f: RiskFacts): string | null {
  const lines = riskLines(f);
  return lines.length ? ["🛡 <b>Сигналы риска</b>", ...lines].join("\n") : null;
}

type PastLead = {
  id: string;
  tg_user_id: string | null;
  tg_username: string | null;
  method: string;
  contact: string;
  status: string;
  outcome: string | null;
  loss_reason: string | null;
  created_at: Date;
};

type Input = {
  /** The request being announced: left out of its own history. */
  leadId?: string | null;
  tgUserId?: number | null;
  method: string;
  contact: string;
  /** The account itself is on the stop list (its own red line is shown already). */
  selfStoplisted?: boolean;
  now?: Date;
};

/** Gather the facts behind riskLines from past requests and the stop list. */
export async function leadRiskFacts(input: Input): Promise<RiskFacts> {
  if (!dbAvailable()) return NO_RISK;
  const key = contactKey(input.method, input.contact);
  if (!key && !input.tgUserId) return NO_RISK;
  const now = input.now ?? new Date();
  const s = sql();
  const me = input.tgUserId ?? null;
  const leadId = input.leadId ?? null;
  // Narrow in SQL, compare exactly in code (one normalisation for both sides).
  const like =
    key?.kind === "phone"
      ? s`regexp_replace(l.contact, '\\D', '', 'g') LIKE ${"%" + key.value}`
      : key
        ? s`(position(${key.value} in lower(l.contact)) > 0 OR lower(l.tg_username) = ${key.value})`
        : s`false`;
  const rows = await s<PastLead[]>`
    SELECT l.id, l.tg_user_id, l.tg_username, l.method, l.contact, l.status, l.outcome,
           l.loss_reason, l.created_at
    FROM leads l
    WHERE l.created_at > ${now}::timestamptz - interval '365 days'
      AND l.id IS DISTINCT FROM ${leadId}::uuid
      AND (${me}::bigint IS NOT NULL AND l.tg_user_id = ${me}::bigint OR ${like})
    ORDER BY l.created_at DESC LIMIT 500`;
  const matches = (l: PastLead) =>
    sameContact(key, contactKey(l.method, l.contact)) ||
    (key?.kind === "tg" && (l.tg_username ?? "").toLowerCase() === key.value);
  const mine = rows.filter((l) => (me !== null && Number(l.tg_user_id) === me) || matches(l));
  const others = new Set(
    rows
      .filter((l) => l.tg_user_id && Number(l.tg_user_id) !== me && matches(l))
      .map((l) => Number(l.tg_user_id)),
  );
  const dayAgo = now.getTime() - 86_400_000;
  const facts: RiskFacts = {
    stoplisted: null,
    otherAccounts: others.size,
    recentRequests: mine.filter((l) => new Date(l.created_at).getTime() > dayAgo).length,
    vanished: mine.filter(
      (l) => l.status === "closed" && l.outcome === "lost" && l.loss_reason === "silent",
    ).length,
  };
  if (!input.selfStoplisted && key) {
    const owner = await stoplistedOwner(key, me, [...others]);
    if (owner) {
      facts.stoplisted = owner.reason;
      facts.stoplistedId = owner.id;
    }
  }
  return facts;
}

/**
 * The stop-list reason of another account this contact belongs to: one that
 * left it in a request, or has it on its client card.
 */
async function stoplistedOwner(
  key: ContactKey,
  me: number | null,
  accounts: number[],
): Promise<{ id: number; reason: string } | null> {
  const s = sql();
  // A fully blocked account (client-ban.ts) counts as listed too.
  const bannedAccount = accounts.find((id) => isBannedId(id));
  if (bannedAccount) return { id: bannedAccount, reason: BANNED_REASON };
  const [tables] = await s<{ stoplist: boolean; clients: boolean }[]>`
    SELECT to_regclass('client_stoplist') IS NOT NULL AS stoplist,
           to_regclass('clients') IS NOT NULL AS clients`;
  if (tables?.stoplist && accounts.length) {
    const [hit] = await s<{ tg_user_id: string; reason: string }[]>`
      SELECT tg_user_id, reason FROM client_stoplist WHERE tg_user_id IN ${s(accounts)} LIMIT 1`;
    if (hit) return { id: Number(hit.tg_user_id), reason: hit.reason };
  }
  // The client cards of listed and blocked people: phones, e-mails, @username.
  if (!tables?.clients) return null;
  type Card = {
    tg_user_id: string;
    tg_username: string | null;
    phones: string[];
    emails: string[];
    reason: string;
  };
  const listed: Card[] = tables.stoplist
    ? await s<Card[]>`
      SELECT c.tg_user_id, c.tg_username, c.phones, c.emails, st.reason
      FROM client_stoplist st JOIN clients c ON c.tg_user_id = st.tg_user_id
      WHERE st.tg_user_id IS DISTINCT FROM ${me}::bigint
      LIMIT 2000`
    : [];
  const blocked = await s<Card[]>`
    SELECT c.tg_user_id, c.tg_username, c.phones, c.emails, ${BANNED_REASON}::text AS reason
    FROM clients c
    WHERE c.status = 'blocked' AND c.tg_user_id IS NOT NULL
      AND c.tg_user_id IS DISTINCT FROM ${me}::bigint
    LIMIT 2000`;
  for (const c of [...listed, ...blocked]) {
    const keys = [
      ...(c.phones ?? []).map((p) => contactKey("phone", p)),
      ...(c.emails ?? []).map((e) => contactKey("email", e)),
      c.tg_username ? contactKey("telegram", c.tg_username) : null,
    ];
    if (keys.some((k) => sameContact(k, key)))
      return { id: Number(c.tg_user_id), reason: c.reason };
  }
  return null;
}

const BANNED_REASON = "заблокирован полностью";

export type RiskCheck = { block: string | null; facts: RiskFacts };

/** The risk block for a new request card. Never throws: a failed check blocks nobody. */
export async function leadRiskCheck(input: Input): Promise<RiskCheck> {
  try {
    const facts = await leadRiskFacts(input);
    return { block: riskBlock(facts), facts };
  } catch (e) {
    console.warn("[lead-risk] check failed:", e instanceof Error ? e.message : e);
    return { block: null, facts: NO_RISK };
  }
}

export const leadRiskBadge = async (input: Input) => (await leadRiskCheck(input)).block;

/** Callback prefix of the one-tap "put this account on the stop list too". */
export const RISK_STOP_CALLBACK = "rstop";

/**
 * Under a card whose contact matched a listed client: the manager puts the
 * new account on the stop list in one tap, with the same reason.
 */
export function riskStopRow(newId: number, listedId: number) {
  return [
    {
      text: "⛔️ Тоже в стоп-лист",
      callback_data: `${RISK_STOP_CALLBACK}:${newId}:${listedId}`,
    },
  ];
}

/** Reason recorded for an account listed because it shares a listed client's contact. */
export const sharedContactReason = (listedId: number, reason: string) =>
  `тот же контакт, что у ${listedId}: ${reason}`.slice(0, 300);
