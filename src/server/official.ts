import { normalizePhone, normalizeTelegram } from "@/lib/contacts";
import {
  parseTrustedManagers,
  TRUSTED_MANAGERS_KEY,
  type TrustedContact,
} from "@/lib/trusted-managers";

// "Is this really Trump Curves?" Impostors write to guests in the agency's name
// (a look-alike @username, a copy of the site, "a deposit for the taxi" to a
// card) — the most common reason a cautious guest never pays or never comes
// back. A guest pastes what they were given and gets a yes or no.
//
// Only what the agency already shows to clients is checked: the public
// contacts, the bot, the channel, the site and the payment details the bot
// sends for club access, plus contacts explicitly approved by the owner.
// Staff accounts and private profile contacts are never imported implicitly.

export type CheckKind = "telegram" | "phone" | "email" | "site" | "payment";
export type OfficialRole =
  "manager" | "bot" | "channel" | "site" | "phone" | "whatsapp" | "email" | "payment";

export type ParsedCheck = { kind: CheckKind; value: string };

export type OfficialSources = {
  /** Owner settings: public manager contact, WhatsApp, phone, email, channel. */
  telegram?: string;
  trustedManagers?: TrustedContact[];
  whatsapp?: string;
  phone?: string;
  email?: string;
  channel?: string;
  /** The bot's @username (without @). */
  bot?: string | null;
  /** Extra @usernames of the same bot (BotFather "Usernames"), without @. */
  botAliases?: Array<string | undefined | null>;
  /** Site addresses (SITE_URL, WEBAPP_URL…). */
  sites?: Array<string | undefined | null>;
  /** Free-text payment details (card, SBP phone, wallet) sent for club access. */
  payments?: Array<string | undefined | null>;
};

export type CheckResult =
  | { status: "official"; role: OfficialRole }
  | { status: "unknown"; kind: CheckKind }
  | { status: "invalid" };

export const CHECK_MAX = 200;

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const WALLET_RE =
  /^(?:0x[a-f0-9]{40}|[13][a-km-zA-HJ-NP-Z1-9]{25,34}|bc1[a-z0-9]{20,80}|T[1-9A-HJ-NP-Za-km-z]{33})$/i;
const DOMAIN_RE = /^(?:[a-z0-9-]+\.)+[a-z]{2,24}$/i;

/** Host of a URL or bare domain, lower-case and without "www.", or null. */
export function siteHost(raw: string | undefined | null): string | null {
  const s = (raw ?? "").trim().toLowerCase();
  if (!s) return null;
  try {
    const host = new URL(/^[a-z][a-z0-9+.-]*:\/\//.test(s) ? s : `https://${s}`).hostname;
    const h = host.replace(/^www\./, "").replace(/\.$/, "");
    return DOMAIN_RE.test(h) ? h : null;
  } catch {
    return null;
  }
}

const digitsOnly = (s: string) => s.replace(/\D/g, "");

/** Recognise what the guest pasted: a Telegram account, phone, email, site or payment detail. */
export function parseCheckInput(raw: string): ParsedCheck | null {
  const s = raw.trim();
  if (s.length > CHECK_MAX) return null;
  if (!s) return null;
  if (EMAIL_RE.test(s) && !/^https?:/i.test(s)) return { kind: "email", value: s.toLowerCase() };
  if (/^(?:https?:\/\/)?(?:www\.)?(?:t\.me|telegram\.me)\//i.test(s)) {
    const path = s.replace(/^(?:https?:\/\/)?(?:www\.)?(?:t\.me|telegram\.me)\//i, "");
    // Invite links (t.me/+abc, t.me/joinchat/abc) are compared as they are.
    if (/^(?:\+|joinchat\/)/i.test(path))
      return { kind: "telegram", value: path.replace(/\/+$/, "").toLowerCase() };
    const user = normalizeTelegram(path.split(/[/?#]/)[0]);
    return user ? { kind: "telegram", value: user.toLowerCase() } : null;
  }
  if (s.startsWith("@")) {
    const user = normalizeTelegram(s);
    return user ? { kind: "telegram", value: user.toLowerCase() } : null;
  }
  if (WALLET_RE.test(s)) return { kind: "payment", value: s.toLowerCase() };
  if (/^\+?[\d\s().-]+$/.test(s)) {
    const digits = digitsOnly(s);
    // Card numbers are 13–19 digits; phones 10–15 (a 16+ digit run is a card).
    if (digits.length >= 16 && digits.length <= 19) return { kind: "payment", value: digits };
    const phone = normalizePhone(s);
    return phone ? { kind: "phone", value: phone } : null;
  }
  if (/^https?:\/\//i.test(s) || (/\./.test(s) && !/\s/.test(s))) {
    const host = siteHost(s);
    return host ? { kind: "site", value: host } : null;
  }
  const user = normalizeTelegram(s);
  return user ? { kind: "telegram", value: user.toLowerCase() } : null;
}

/** Card numbers, phones and wallet addresses mentioned in free-text payment details. */
export function paymentTokens(details: string): { digits: string[]; wallets: string[] } {
  const digits = new Set<string>();
  // "2200 1234 5678 9012", "+7 999 123-45-67": runs of digits with separators.
  for (const m of details.matchAll(/\+?\d[\d\s().-]{8,}\d/g)) {
    const d = digitsOnly(m[0]);
    if (d.length >= 10 && d.length <= 19) {
      digits.add(d);
      const phone = normalizePhone(m[0]);
      if (phone) digits.add(digitsOnly(phone));
    }
  }
  const wallets = new Set<string>();
  for (const w of details.split(/[\s,;:]+/)) if (WALLET_RE.test(w)) wallets.add(w.toLowerCase());
  return { digits: [...digits], wallets: [...wallets] };
}

const tgOf = (v: string | undefined | null) => {
  const s = (v ?? "").trim();
  if (!s) return null;
  const parsed = parseCheckInput(s);
  return parsed?.kind === "telegram" ? parsed.value : null;
};
const phoneOf = (v: string | undefined | null) => {
  const p = normalizePhone((v ?? "").trim());
  return p ? digitsOnly(p) : null;
};

/** Does what the guest pasted belong to the agency? */
export function checkOfficial(raw: string, src: OfficialSources): CheckResult {
  const input = parseCheckInput(raw);
  if (!input) return { status: "invalid" };
  const yes = (role: OfficialRole): CheckResult => ({ status: "official", role });

  if (src.trustedManagers?.some((c) => c.kind === input.kind && c.value === input.value))
    return yes("manager");

  if (input.kind === "telegram") {
    if (input.value === tgOf(src.telegram)) return yes("manager");
    if (src.bot && input.value === src.bot.replace(/^@/, "").toLowerCase()) return yes("bot");
    if ((src.botAliases ?? []).some((a) => tgOf(a) === input.value)) return yes("bot");
    if (input.value === tgOf(src.channel)) return yes("channel");
  }
  if (input.kind === "phone") {
    const d = digitsOnly(input.value);
    if (d === phoneOf(src.phone)) return yes("phone");
    if (d === phoneOf(src.whatsapp)) return yes("whatsapp");
  }
  if (input.kind === "email" && input.value === (src.email ?? "").trim().toLowerCase())
    return yes("email");
  if (input.kind === "site") {
    for (const site of src.sites ?? []) if (input.value === siteHost(site)) return yes("site");
  }
  if (input.kind === "payment" || input.kind === "phone") {
    const d = digitsOnly(input.value);
    for (const details of src.payments ?? []) {
      if (!details) continue;
      const tokens = paymentTokens(details);
      if (input.kind === "payment" && tokens.wallets.includes(input.value)) return yes("payment");
      if (d && tokens.digits.includes(d)) return yes("payment");
    }
  }
  return { status: "unknown", kind: input.kind };
}

/** Everything the agency publishes, read from owner settings and the environment. */
export async function loadOfficialSources(): Promise<OfficialSources> {
  const { dbAvailable, getSettings } = await import("./db");
  const { getBotStatus } = await import("@/bot/status");
  const { CONTACTS } = await import("@/lib/site");
  const settings: Record<string, string> = dbAvailable()
    ? await getSettings().catch(() => ({}) as Record<string, string>)
    : {};
  const env = process.env;
  let trustedManagers: TrustedContact[] = [];
  try {
    trustedManagers = parseTrustedManagers(settings[TRUSTED_MANAGERS_KEY] ?? "");
  } catch {
    // Malformed settings cannot grant trust to a partially parsed contact.
  }
  return {
    trustedManagers,
    telegram: settings.telegram || CONTACTS.telegram,
    whatsapp: settings.whatsapp || CONTACTS.whatsapp,
    phone: settings.phone || CONTACTS.phone,
    email: settings.email || CONTACTS.email,
    channel: settings.info_channel,
    bot: getBotStatus().username,
    botAliases: (env.BOT_ALIASES ?? "").split(/[\s,]+/),
    sites: [env.SITE_URL, env.VITE_SITE_URL, env.WEBAPP_URL, env.PUBLIC_URL],
    payments: Object.entries(settings)
      .filter(([k]) => /^club_payment_[a-z]+_details$/.test(k))
      .map(([, v]) => v),
  };
}
