import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Gift, Star } from "lucide-react";
import { useI18n } from "@/lib/i18n";
import { LOCALE_REGISTRY } from "@/lib/site";
import {
  getInitData,
  haptic,
  invoiceIsOpen,
  openExternal,
  openInvoice,
  tg,
  waitForInitData,
} from "@/lib/telegram";
import { createGiftInvoice, getGiftState } from "@/lib/gifts.server";
import { fetchBotUsername } from "@/lib/catalog.server";
import { telegramUserCacheKey } from "@/lib/useClosedCatalog";

// Anonymous gift of closed-catalogue access (paid in Stars). The copy lives
// here, not in the shared dictionaries: it belongs to this panel only.

const COPY = {
  ru: {
    eyebrow: "Новое",
    title: "Подарок без имени",
    lede: "Подарите другу доступ к закрытому каталогу. Вы получите ссылку, которую можно переслать в любой чат: в превью нет ни названия, ни слова об агентстве.",
    p1: "Друг не узнает, от кого подарок, если вы сами не скажете.",
    p2: "Вы не узнаете, кто его открыл: придёт только «подарок открыт».",
    p3: "Ссылка срабатывает один раз. Неоткрытый подарок можно вернуть.",
    forever: "Навсегда · все города",
    giftBtn: "Подарить",
    paid: "Готово. Ссылка-подарок уже в чате с ботом: перешлите её другу.",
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
    forever: "Forever · all cities",
    giftBtn: "Give",
    paid: "Done. The gift link is in your chat with the bot: forward it to your friend.",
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
    forever: "وصول دائم · كل المدن",
    giftBtn: "أهدِ",
    paid: "تم. رابط الهدية في محادثتك مع البوت: أرسله إلى صديقك.",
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
  const { data } = useQuery({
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

  const openBot = () => {
    if (!botName) return false;
    openExternal(`https://t.me/${botName}?start=gift`);
    return true;
  };

  const give = async (plan: "forever") => {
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
          {(["forever"] as const)
            .filter((plan) => !data || data.prices[plan] <= data.starsMax)
            .map((plan) => (
              <li key={plan} className="border border-line rounded-2xl p-5 flex flex-col gap-3">
                <p className="text-ink">{c.forever}</p>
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

        <div aria-live="polite" className="mt-4 text-[0.9375rem] text-ink">
          {notice && <p>{notice}</p>}
        </div>
        <p className="mt-4 text-[12px] leading-relaxed text-ink-muted">{c.adults}</p>
      </div>
    </section>
  );
}
