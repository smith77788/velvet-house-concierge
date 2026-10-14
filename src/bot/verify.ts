import type { Bot } from "grammy";
import { checkOfficial, loadOfficialSources } from "@/server/official";
import { fixedWindowLimiter } from "@/lib/rate-limit";
import { VERIFY_TEXT } from "@/lib/verify-text";
import { guestLocale } from "@/server/inquiry";

// /check <@username | phone | link | card | wallet> — the bot's side of the
// "is this really us?" check on /verify. Same sources, same answers.

const allow = fixedWindowLimiter({ windowMs: 10 * 60 * 1000, max: 20, maxKeys: 10_000 });

const USAGE: Record<"ru" | "en" | "ar", string> = {
  ru: "Отправьте /check и то, что нужно проверить, например:\n/check @username\n/check +7 999 123-45-67\n/check 2200 0000 0000 0000",
  en: "Send /check followed by what to check, for example:\n/check @username\n/check +44 20 0000 0000\n/check example.com",
  ar: "أرسل /check متبوعاً بما تريد التحقق منه، مثلاً:\n/check @username\n/check example.com",
};

/** How to use /check, for the guest menu's "verify it's us" button. */
export const checkUsage = (lang: "ru" | "en" | "ar"): string => USAGE[lang];

export function checkReply(
  result: ReturnType<typeof checkOfficial>,
  lang: "ru" | "en" | "ar",
): string {
  const T = VERIFY_TEXT[lang] ?? VERIFY_TEXT.en;
  if (result.status === "invalid") return T.invalid;
  if (result.status === "official")
    return `✅ ${T.official} · ${T.roles[result.role]}\n${T.officialHint}`;
  const note = result.kind === "telegram" || result.kind === "phone" ? `\n\n${T.modelNote}` : "";
  return `⚠️ ${T.unknown}\n${T.unknownHint}${note}`;
}

export function registerVerify(bot: Bot) {
  bot.command(["check", "verify"], async (ctx) => {
    const lang = guestLocale(ctx.from?.language_code);
    const value = String(ctx.match ?? "").trim();
    if (!value) return void (await ctx.reply(USAGE[lang]));
    if (!allow(`tg:${ctx.from?.id ?? 0}`))
      return void (await ctx.reply((VERIFY_TEXT[lang] ?? VERIFY_TEXT.en).rateLimited));
    const result = checkOfficial(value, await loadOfficialSources());
    await ctx.reply(checkReply(result, lang), { link_preview_options: { is_disabled: true } });
  });
}
