// Which marketing channels may be used, and where.
//
// Two layers:
//  1. BANNED_CHANNELS is fixed in code. These platforms forbid promoting
//     escort and adult services in their own rules; using them gets the ads
//     account, the business number or the whole bot banned. No admin setting
//     can switch them on: the server refuses every campaign that names one.
//  2. Every other known channel is open in every country by default (the
//     owner's decision, Oct 2026). mkt_channel_policies only records where
//     the owner chose to switch a channel off ("blocked").
// Messages to a person (bot, e-mail, SMS) still need that person's consent
// and a clean stop list: see consent.ts.

export const MARKETING_CHANNELS = [
  "tg_own_channel",
  "tg_partner_channel",
  "tg_bot_message",
  "seo",
  "referral",
  "email",
  "sms",
] as const;
export type MarketingChannel = (typeof MARKETING_CHANNELS)[number];

export const CHANNEL_LABEL: Record<MarketingChannel, string> = {
  tg_own_channel: "Свой Telegram-канал",
  tg_partner_channel: "Размещение в чужом Telegram-канале",
  tg_bot_message: "Сообщение бота (только с согласием)",
  seo: "Поиск (SEO)",
  referral: "Приглашения гостей",
  email: "E-mail (только с согласием)",
  sms: "SMS (только с согласием)",
};

export const BANNED_CHANNELS = {
  whatsapp_business: "WhatsApp Business: правила Meta запрещают эскорт и интим-услуги",
  google_ads: "Google Ads: политика запрещает рекламу эскорта и платных знакомств",
  meta_ads: "Meta Ads (Facebook, Instagram): запрет на взрослые услуги",
  telegram_ads: "Telegram Ads: запрет на взрослый контент и эскорт",
  yandex_direct: "Яндекс Директ: запрет на рекламу интим-услуг",
  tiktok_ads: "TikTok Ads: запрет на взрослые услуги",
} as const;
export type BannedChannel = keyof typeof BANNED_CHANNELS;

export function bannedReason(channel: string): string | null {
  const key = channel.trim().toLowerCase();
  return Object.hasOwn(BANNED_CHANNELS, key) ? BANNED_CHANNELS[key as BannedChannel] : null;
}

export const isMarketingChannel = (v: unknown): v is MarketingChannel =>
  typeof v === "string" && (MARKETING_CHANNELS as readonly string[]).includes(v);

/** Countries the agency works in today; the owner may add more pairs later. */
export const MARKETING_COUNTRIES = ["RU", "AE"] as const;
export const COUNTRY_RE = /^[A-Z]{2}$/;

export type PolicyStatus = "allowed" | "blocked" | "needs_review";

export type ChannelPolicy = {
  channel: string;
  country: string;
  status: PolicyStatus;
  rule_ref: string;
  reviewed_by: string | null;
  reviewed_at: string | Date | null;
  review_due: string | Date | null;
};

export type PolicyVerdict = { ok: true } | { ok: false; reason: string };

/** May this channel be used in this country? Open unless banned or switched off. */
export function policyVerdict(
  channel: string,
  country: string,
  row: ChannelPolicy | null | undefined,
): PolicyVerdict {
  const banned = bannedReason(channel);
  if (banned) return { ok: false, reason: banned };
  if (!isMarketingChannel(channel)) return { ok: false, reason: "Неизвестный канал" };
  if (!COUNTRY_RE.test(country)) return { ok: false, reason: "Неизвестная страна" };
  if (row?.status === "blocked")
    return { ok: false, reason: "Канал выключен владельцем для этой страны" };
  return { ok: true };
}
