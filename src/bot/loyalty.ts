import { InlineKeyboard, type Bot, type Context } from "grammy";
import { dbAvailable } from "@/server/db";
import { escapeHtml as esc } from "@/server/inquiry";
import { LEVELS, loyaltyState, refLink } from "@/server/loyalty";

// /bonus: the guest's status, perks and personal invitation link.

export function bonusText(
  s: Awaited<ReturnType<typeof loyaltyState>>,
  bot: string,
  locale = "ru",
): string {
  const ru = locale === "ru";
  const link = refLink(bot, s.refCode);
  const ladder = LEVELS.map((l) => (l.id === s.level ? `<b>${l.name}</b>` : l.name)).join(" → ");
  return [
    ru ? `✦ <b>Ваш статус: ${s.levelName}</b>` : `✦ <b>Your status: ${s.levelName}</b>`,
    ladder,
    "",
    ru
      ? `Выполненных запросов: ${s.visits} · гостей по вашей рекомендации: ${s.referrals}`
      : `Fulfilled requests: ${s.visits} · guests you recommended: ${s.referrals}`,
    s.next
      ? ru
        ? `До ${s.next.name}: ещё ${s.next.need}`
        : `To ${s.next.name}: ${s.next.need} more`
      : ru
        ? "Это наш высший статус."
        : "This is our highest status.",
    "",
    ru ? `<b>Привилегии:</b> ${esc(s.perks)}` : `<b>Perks:</b> ${esc(s.perks)}`,
    "",
    ru
      ? "Порекомендуйте нас другу: когда он воспользуется услугами, ваш статус вырастет. Ваша личная ссылка:"
      : "Recommend us to a friend: once they use our services, your status grows. Your personal link:",
    link,
  ].join("\n");
}

export function privilegesKeyboard(share: string, locale: string, webAppUrl?: string) {
  const ru = locale === "ru";
  const kb = new InlineKeyboard().url(ru ? "↗ Поделиться ссылкой" : "↗ Share the link", share);
  if (webAppUrl?.startsWith("https://")) {
    kb.row().webApp(ru ? "✦ Мои привилегии" : "✦ My privileges", `${webAppUrl}/privileges`);
  }
  return kb;
}

export function registerLoyalty(bot: Bot, opts: { webAppUrl?: string } = {}) {
  bot.command("bonus", (ctx) => sendBonus(ctx, opts.webAppUrl));
}

/** Status, perks and the personal link (/bonus, or t.me/<bot>?start=bonus). */
export async function sendBonus(ctx: Context, webAppUrl?: string) {
  if (!ctx.from) return;
  if (!dbAvailable()) return void (await ctx.reply("Программа привилегий пока недоступна."));
  const locale = ctx.from.language_code?.startsWith("ru") ? "ru" : "en";
  const s = await loyaltyState(ctx.from.id, locale);
  const link = refLink(ctx.me.username, s.refCode);
  const share = `https://t.me/share/url?url=${encodeURIComponent(link)}`;
  await ctx.reply(bonusText(s, ctx.me.username, locale), {
    parse_mode: "HTML",
    link_preview_options: { is_disabled: true },
    reply_markup: privilegesKeyboard(share, locale, webAppUrl),
  });
}
