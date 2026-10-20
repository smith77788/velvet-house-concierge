// Which marketing channels may be used, and where.
//
// Every known channel is open in every country by default (the owner's
// decision, Oct 2026). mkt_channel_policies only records where the owner
// chose to switch a channel off ("blocked").
// The ad platforms in PLATFORM_WARNINGS are open too (the owner's decision,
// Oct 2026: they test moderation themselves). Their rules on adult and
// escort ads are shown as a reminder only; the platform itself may reject
// the ad or limit the account.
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
  "google_ads",
  "meta_ads",
  "telegram_ads",
  "yandex_direct",
  "tiktok_ads",
  "whatsapp_business",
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
  google_ads: "Google Ads",
  meta_ads: "Meta Ads (Facebook, Instagram)",
  telegram_ads: "Telegram Ads",
  yandex_direct: "Яндекс Директ",
  tiktok_ads: "TikTok Ads",
  whatsapp_business: "WhatsApp Business (только с согласием)",
};

/** Reminders only: these platforms moderate adult and escort ads strictly. */
export const PLATFORM_WARNINGS: Partial<Record<MarketingChannel, string>> = {
  google_ads: "Google Ads: модерация может отклонить объявление или ограничить аккаунт",
  meta_ads: "Meta Ads: модерация может отклонить объявление или ограничить аккаунт",
  telegram_ads: "Telegram Ads: модерация может отклонить объявление",
  yandex_direct: "Яндекс Директ: модерация может отклонить объявление",
  tiktok_ads: "TikTok Ads: модерация может отклонить объявление или ограничить аккаунт",
  whatsapp_business:
    "WhatsApp Business: рассылки только тем, кто согласился, иначе Meta блокирует номер",
};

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

/** May this channel be used in this country? Open unless switched off. */
export function policyVerdict(
  channel: string,
  country: string,
  row: ChannelPolicy | null | undefined,
): PolicyVerdict {
  if (!isMarketingChannel(channel)) return { ok: false, reason: "Неизвестный канал" };
  if (!COUNTRY_RE.test(country)) return { ok: false, reason: "Неизвестная страна" };
  if (row?.status === "blocked")
    return { ok: false, reason: "Канал выключен владельцем для этой страны" };
  return { ok: true };
}
