import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Gift, Link2, Star, Ticket } from "lucide-react";
import { useI18n } from "@/lib/i18n";
import { LOCALE_REGISTRY } from "@/lib/site";
import { cityName } from "@/lib/cities";
import {
  getInitData,
  haptic,
  invoiceIsOpen,
  openExternal,
  openInvoice,
  tg,
  waitForInitData,
} from "@/lib/telegram";
import { createGiftInvoice, createGuestPass, getGiftState } from "@/lib/gifts.server";
import { fetchBotUsername } from "@/lib/catalog.server";
import { telegramUserCacheKey } from "@/lib/useClosedCatalog";

// Anonymous gift of closed-catalogue access (paid in Stars) and free guest
// passes for friends of guests with access. The copy lives here, not in the
// shared dictionaries: it belongs to this panel only.

const COPY = {
  ru: {
    eyebrow: "Новое",
    title: "Подарок без имени",
    lede: "Подарите другу доступ к закрытому каталогу. Вы получите ссылку, которую можно переслать в любой чат: в превью нет ни названия, ни слова об агентстве.",
    p1: "Друг не узнает, от кого подарок, если вы сами не скажете.",
    p2: "Вы не узнаете, кто его открыл: придёт только «подарок открыт».",
    p3: "Ссылка срабатывает один раз. Неоткрытый подарок можно вернуть.",
    month: "30 дней · все города",
    year: "12 месяцев · все города",
    giftBtn: "Подарить",
    paid: "Готово. Ссылка-подарок уже в чате с ботом: перешлите её другу.",
    passTitle: "Гостевые пропуска",
    passText:
      "Пригласите друга посмотреть закрытый каталог бесплатно на {hours} часов. Ваше имя мы не называем.",
    passLeft: "Осталось в этом месяце: {left} из {total}",
    passBtn: "Пригласить друга",
    passNone: "Пропуска на этот месяц закончились. Неоткрытые ссылки возвращаются через неделю.",
    passReady: "Пропуск готов. Ссылка срабатывает один раз, она же есть в чате с ботом.",
    passBlocked:
      "Доступ, полученный в подарок или по гостевому пропуску, нельзя передать дальше. Пропуска для друзей появятся, когда вы оформите доступ сами.",
    share: "Отправить другу",
    copy: "Скопировать ссылку",
    copied: "Скопировано",
    loading: "Секунду…",
    error: "Не получилось. Попробуйте ещё раз чуть позже.",
    onlyTelegram: "Подарки оформляются в Telegram: откроем бота.",
    adults: "Только для совершеннолетних (18+). Оплачивается просмотр анкет, не встречи.",
  },
  en: {
    eyebrow: "New",
    title: "A gift without a name",
    lede: "Give a friend access to the private catalogue. You get a link to forward to any chat: the preview names neither us nor the agency.",
    p1: "Your friend won't know who sent it unless you tell them.",
    p2: "You won't learn who opened it: you only hear “your gift was opened”.",
    p3: "The link works once. An unopened gift can be refunded.",
    month: "30 days · all cities",
    year: "12 months · all cities",
    giftBtn: "Give",
    paid: "Done. The gift link is in your chat with the bot: forward it to your friend.",
    passTitle: "Guest passes",
    passText:
      "Invite a friend to see the private catalogue free for {hours} hours. We never tell them your name.",
    passLeft: "Left this month: {left} of {total}",
    passBtn: "Invite a friend",
    passNone: "No passes left this month. Unopened links come back after a week.",
    passReady: "Your pass is ready. The link works once; it's also in your chat with the bot.",
    passBlocked:
      "Access received as a gift or a guest pass can't be passed on. Guest passes for friends appear once you get access yourself.",
    share: "Send to a friend",
    copy: "Copy link",
    copied: "Copied",
    loading: "One moment…",
    error: "That didn't work. Please try again a little later.",
    onlyTelegram: "Gifts are made in Telegram: opening the bot.",
    adults: "Adults only (18+). It pays for viewing profiles, not for meetings.",
  },
  ar: {
    eyebrow: "جديد",
    title: "هدية بلا اسم",
    lede: "أهدِ صديقك وصولاً إلى الكتالوج الخاص. ستحصل على رابط يمكنك إرساله إلى أي محادثة، ولا تظهر في المعاينة أي إشارة إلى الوكالة.",
    p1: "لن يعرف صديقك من أرسل الهدية إلا إذا أخبرته بنفسك.",
    p2: "لن تعرف من فتحها: ستصلك فقط رسالة «تم فتح هديتك».",
    p3: "الرابط يعمل مرة واحدة. يمكن استرداد الهدية غير المفتوحة.",
    month: "30 يوماً · كل المدن",
    year: "12 شهراً · كل المدن",
    giftBtn: "أهدِ",
    paid: "تم. رابط الهدية في محادثتك مع البوت: أرسله إلى صديقك.",
    passTitle: "تذاكر الضيوف",
    passText: "ادعُ صديقاً لمشاهدة الكتالوج الخاص مجاناً لمدة {hours} ساعة. لا نذكر اسمك أبداً.",
    passLeft: "المتبقي هذا الشهر: {left} من {total}",
    passBtn: "ادعُ صديقاً",
    passNone: "نفدت تذاكر هذا الشهر. الروابط غير المفتوحة تعود بعد أسبوع.",
    passReady: "التذكرة جاهزة. الرابط يعمل مرة واحدة، وهو أيضاً في محادثتك مع البوت.",
    passBlocked:
      "لا يمكن نقل الوصول الذي حصلت عليه كهدية أو بتذكرة ضيف إلى شخص آخر. ستظهر تذاكر الأصدقاء عندما تشترك بنفسك.",
    share: "أرسل إلى صديق",
    copy: "انسخ الرابط",
    copied: "تم النسخ",
    loading: "لحظة…",
    error: "لم ينجح ذلك. حاول مرة أخرى بعد قليل.",
    onlyTelegram: "تُرسل الهدايا عبر تيليجرام: نفتح البوت.",
    adults: "للبالغين فقط (18+). الدفع مقابل مشاهدة الملفات، لا مقابل اللقاءات.",
  },
} as const;

type Copy = { [K in keyof (typeof COPY)["ru"]]: string };

export function GiftPanel() {
  const { locale } = useI18n();
  const c: Copy = locale in COPY ? COPY[locale as keyof typeof COPY] : COPY.ru;
  const nf = (n: number) => n.toLocaleString(LOCALE_REGISTRY[locale].dateLocale);

  const [sessionKey, setSessionKey] = useState(() => telegramUserCacheKey(getInitData()));
  useEffect(() => {
    let alive = true;
    void waitForInitData(5000).then((d) => {
      if (alive) setSessionKey(telegramUserCacheKey(d));
    });
    return () => {
      alive = false;
    };
  }, []);
  const { data, refetch } = useQuery({
    queryKey: ["gift-state", sessionKey],
    queryFn: async () => getGiftState({ data: { initData: await waitForInitData(5000) } }),
    staleTime: 30_000,
  });
  const { data: botName } = useQuery({
    queryKey: ["bot-username"],
    queryFn: () => fetchBotUsername(),
    staleTime: Infinity,
  });

  const [busy, setBusy] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [pass, setPass] = useState<{ link: string | null; share: string | null } | null>(null);
  const [copied, setCopied] = useState(false);

  const openBot = () => {
    if (!botName) return false;
    openExternal(`https://t.me/${botName}?start=gift`);
    return true;
  };

  const give = async (plan: "month" | "year") => {
    // Telegram's payment sheet is already up: a second invoice could not open.
    if (invoiceIsOpen()) return;
    haptic.tap();
    setNotice(null);
    const initData = getInitData() || (await waitForInitData(5000));
    const w = tg();
    if (!initData || !w?.openInvoice) {
      setNotice(c.onlyTelegram);
      openBot();
      return;
    }
    setBusy(plan);
    try {
      const res = await createGiftInvoice({ data: { initData, plan } });
      if (!res.ok) {
        haptic.error();
        setNotice(res.reason === "unauthorized" ? c.onlyTelegram : c.error);
        return;
      }
      openInvoice(res.link, (status) => {
        if (status === "paid") {
          haptic.success();
          setNotice(c.paid);
        } else if (status === "failed") {
          haptic.error();
          setNotice(c.error);
        }
      });
    } catch {
      haptic.error();
      setNotice(c.error);
    } finally {
      setBusy(null);
    }
  };

  const invite = async () => {
    haptic.tap();
    setNotice(null);
    const initData = getInitData() || (await waitForInitData(5000));
    if (!initData) {
      setNotice(c.onlyTelegram);
      openBot();
      return;
    }
    setBusy("pass");
    try {
      const res = await createGuestPass({ data: { initData } });
      if (!res.ok) {
        haptic.error();
        setNotice(
          res.reason === "limit" ? c.passNone : res.reason === "not_paid" ? c.passBlocked : c.error,
        );
        return;
      }
      haptic.success();
      setPass({ link: res.link, share: res.share });
      setCopied(false);
      void refetch();
    } catch {
      haptic.error();
      setNotice(c.error);
    } finally {
      setBusy(null);
    }
  };

  const copy = async (link: string) => {
    try {
      await navigator.clipboard.writeText(link);
      haptic.success();
      setCopied(true);
    } catch {
      /* the link stays visible to copy by hand */
    }
  };

  const passes = data?.passes ?? null;
  const hours = (data?.passDays ?? 2) * 24;

  return (
    <section className="container-page mt-14 md:mt-20" aria-labelledby="gift-title">
      <div className="max-w-3xl">
        <p className="meta text-brand-2 inline-flex items-center gap-2">
          <Gift className="w-4 h-4" strokeWidth={1.5} aria-hidden="true" />
          {c.eyebrow}
        </p>
        <h2
          id="gift-title"
          className="mt-2 serif text-[2rem] md:text-[2.5rem] leading-tight text-ink"
        >
          {c.title}
        </h2>
        <p className="mt-3 text-[1.0625rem] leading-relaxed text-ink-2">{c.lede}</p>
        <ul className="mt-4 space-y-1.5 text-[0.9375rem] text-ink-2">
          {[c.p1, c.p2, c.p3].map((line) => (
            <li key={line} className="flex gap-2.5">
              <span className="text-brand" aria-hidden="true">
                ✦
              </span>
              <span>{line}</span>
            </li>
          ))}
        </ul>

        <ul className="mt-6 grid sm:grid-cols-2 gap-3">
          {/* A gift is one Stars invoice: plans above Telegram's limit aren't gifted here. */}
          {(["month", "year"] as const)
            .filter((plan) => !data || data.prices[plan] <= data.starsMax)
            .map((plan) => (
              <li key={plan} className="border border-line p-5 flex flex-col gap-3">
                <p className="text-ink">{plan === "month" ? c.month : c.year}</p>
                <p className="numeral text-[1.75rem] leading-none tabular-nums inline-flex items-center gap-2">
                  {data ? nf(data.prices[plan]) : "—"}
                  <Star
                    className="w-[0.6em] h-[0.6em] text-brand fill-current"
                    strokeWidth={0}
                    aria-hidden="true"
                  />
                  <span className="sr-only">Telegram Stars</span>
                </p>
                <button
                  type="button"
                  className="btn-primary mt-auto"
                  disabled={busy !== null || data?.available === false}
                  onClick={() => void give(plan)}
                >
                  {busy === plan ? c.loading : c.giftBtn}
                </button>
              </li>
            ))}
        </ul>

        {passes && (
          <div className="mt-6 border border-brand p-5 bg-brand-tint">
            <p className="flex items-center gap-2 text-ink font-medium">
              <Ticket className="w-4 h-4 text-brand" strokeWidth={1.5} aria-hidden="true" />
              {c.passTitle}
              {passes.scope !== "all" && (
                <span className="text-ink-muted font-normal">
                  · {cityName(passes.scope, locale)}
                </span>
              )}
            </p>
            <p className="mt-2 text-[0.9375rem] text-ink-2">
              {c.passText.replace("{hours}", String(hours))}
            </p>
            <p className="mt-1 text-[13px] text-ink-muted tabular-nums">
              {c.passLeft
                .replace("{left}", String(passes.left))
                .replace("{total}", String(passes.total))}
            </p>
            <button
              type="button"
              className="btn-secondary mt-4"
              disabled={busy !== null || passes.left === 0}
              onClick={() => void invite()}
            >
              {busy === "pass" ? c.loading : passes.left === 0 ? c.passNone : c.passBtn}
            </button>
            {pass && (
              <div className="mt-4 border-t border-line pt-4 text-[0.9375rem]">
                <p className="text-ink">{c.passReady}</p>
                {pass.link && (
                  <p className="mt-2 flex items-center gap-2 text-ink-2 break-all">
                    <Link2 className="w-4 h-4 shrink-0" strokeWidth={1.5} aria-hidden="true" />
                    <span dir="ltr">{pass.link}</span>
                  </p>
                )}
                <div className="mt-3 flex flex-wrap gap-2">
                  {pass.share && (
                    <button
                      type="button"
                      className="btn-primary"
                      onClick={() => {
                        haptic.tap();
                        openExternal(pass.share!);
                      }}
                    >
                      {c.share}
                    </button>
                  )}
                  {pass.link && (
                    <button
                      type="button"
                      className="btn-secondary"
                      onClick={() => void copy(pass.link!)}
                    >
                      {copied ? c.copied : c.copy}
                    </button>
                  )}
                </div>
              </div>
            )}
          </div>
        )}

        {!passes && data?.passesBlocked && (
          <div className="mt-6 border border-line p-5">
            <p className="flex items-center gap-2 text-ink font-medium">
              <Ticket className="w-4 h-4 text-ink-muted" strokeWidth={1.5} aria-hidden="true" />
              {c.passTitle}
            </p>
            <p className="mt-2 text-[0.9375rem] text-ink-2">{c.passBlocked}</p>
          </div>
        )}

        <div aria-live="polite" className="mt-4 text-[0.9375rem] text-ink">
          {notice && <p>{notice}</p>}
        </div>
        <p className="mt-4 text-[12px] leading-relaxed text-ink-muted">{c.adults}</p>
      </div>
    </section>
  );
}
