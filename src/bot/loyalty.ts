import { InlineKeyboard, type Bot, type Context } from "grammy";
import { dbAvailable } from "@/server/db";
import { escapeHtml as esc, guestLocale } from "@/server/inquiry";
import { LEVELS, loyaltyState, refLink } from "@/server/loyalty";

// /bonus: the guest's status, perks and personal invitation link.

const BONUS_TEXT = {
  ru: {
    status: (n: string) => `✦ <b>Ваш статус: ${n}</b>`,
    counts: (v: number, r: number) =>
      `Выполненных запросов: ${v} · гостей по вашей рекомендации: ${r}`,
    next: (n: string, k: number) => `До ${n}: ещё ${k}`,
    top: "Это наш высший статус.",
    perks: "Привилегии:",
    invite:
      "Порекомендуйте нас другу: когда он воспользуется услугами, ваш статус вырастет. Ваша личная ссылка:",
    share: "↗ Поделиться ссылкой",
    privileges: "✦ Мои привилегии",
    unavailable: "Программа привилегий пока недоступна. Попробуйте позже.",
  },
  en: {
    status: (n: string) => `✦ <b>Your status: ${n}</b>`,
    counts: (v: number, r: number) => `Fulfilled requests: ${v} · guests you recommended: ${r}`,
    next: (n: string, k: number) => `To ${n}: ${k} more`,
    top: "This is our highest status.",
    perks: "Perks:",
    invite:
      "Recommend us to a friend: once they use our services, your status grows. Your personal link:",
    share: "↗ Share the link",
    privileges: "✦ My privileges",
    unavailable: "The privileges programme is not available yet. Please try later.",
  },
  ar: {
    status: (n: string) => `✦ <b>مستواك: ${n}</b>`,
    counts: (v: number, r: number) => `الطلبات المنفّذة: ${v} · ضيوف بتوصيتك: ${r}`,
    next: (n: string, k: number) => `حتى ${n}: ${k} أخرى`,
    top: "هذا أعلى مستوى لدينا.",
    perks: "الامتيازات:",
    invite: "أوصِ صديقًا بنا: عندما يستفيد من خدماتنا يرتفع مستواك. رابطك الشخصي:",
    share: "↗ مشاركة الرابط",
    privileges: "✦ امتيازاتي",
    unavailable: "برنامج الامتيازات غير متاح بعد. حاول لاحقًا.",
  },
};

export function bonusText(
  s: Awaited<ReturnType<typeof loyaltyState>>,
  bot: string,
  locale = "ru",
): string {
  const t = BONUS_TEXT[guestLocale(locale)];
  const link = refLink(bot, s.refCode);
  const ladder = LEVELS.map((l) => (l.id === s.level ? `<b>${l.name}</b>` : l.name)).join(" → ");
  return [
    t.status(s.levelName),
    ladder,
    "",
    t.counts(s.visits, s.referrals),
    s.next ? t.next(s.next.name, s.next.need) : t.top,
    "",
    `<b>${t.perks}</b> ${esc(s.perks)}`,
    "",
    t.invite,
    link,
  ].join("\n");
}

export function privilegesKeyboard(share: string, locale: string, webAppUrl?: string) {
  const t = BONUS_TEXT[guestLocale(locale)];
  const kb = new InlineKeyboard().url(t.share, share);
  if (webAppUrl?.startsWith("https://")) {
    kb.row().webApp(t.privileges, `${webAppUrl}/privileges`);
  }
  return kb;
}

export function registerLoyalty(bot: Bot, opts: { webAppUrl?: string } = {}) {
  bot.command("bonus", (ctx) => sendBonus(ctx, opts.webAppUrl));
}

/** Status, perks and the personal link (/bonus, or t.me/<bot>?start=bonus). */
export async function sendBonus(ctx: Context, webAppUrl?: string) {
  if (!ctx.from) return;
  const locale = guestLocale(ctx.from.language_code);
  if (!dbAvailable()) return void (await ctx.reply(BONUS_TEXT[locale].unavailable));
  const s = await loyaltyState(ctx.from.id, locale);
  const link = refLink(ctx.me.username, s.refCode);
  const share = `https://t.me/share/url?url=${encodeURIComponent(link)}`;
  await ctx.reply(bonusText(s, ctx.me.username, locale), {
    parse_mode: "HTML",
    link_preview_options: { is_disabled: true },
    reply_markup: privilegesKeyboard(share, locale, webAppUrl),
  });
}
