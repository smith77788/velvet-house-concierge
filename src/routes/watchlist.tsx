import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { ArrowUpRight, Bell, X } from "lucide-react";
import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { getMyAvailabilityWatches, cancelMyAvailabilityWatch } from "@/lib/watchlist.server";
import { haptic, openExternal, waitForInitData } from "@/lib/telegram";
import { toast } from "@/lib/toast";
import { fetchBotUsername } from "@/lib/catalog.server";
import { useI18n } from "@/lib/i18n";
import { formatDay } from "@/lib/calendar";
import { BRAND, localeFromSearch, type LocaleCode } from "@/lib/site";
import { useAppBack } from "@/lib/use-app-back";

export const Route = createFileRoute("/watchlist")({
  head: ({ match }) => ({
    meta: [
      { title: `${LABELS[localeFromSearch(match.search)].title} — ${BRAND.name}` },
      { name: "robots", content: "noindex, nofollow" },
    ],
  }),
  component: WatchlistPage,
});

const LABELS = {
  ru: {
    eyebrow: "Приватное пространство",
    title: "Мои наблюдения",
    lede: "Сохранённые окна доступности остаются в вашем Telegram-профиле и видны консьержу только для обработки запроса.",
    empty: "Пока нет активных наблюдений.",
    any: "Любая ближайшая дата",
    remove: "Отключить",
    back: "Вернуться в каталог",
    telegram:
      "Войдите через Telegram или откройте приложение из Telegram, чтобы увидеть свои наблюдения.",
    open: "Открыть в Telegram",
    signin: "Войти",
    emptyHint:
      "Откройте анкету и нажмите «Следить за доступностью»: консьерж сообщит, когда окно освободится.",
    loadError: "Не удалось загрузить наблюдения. Проверьте связь и попробуйте ещё раз.",
    retry: "Повторить",
    removeFailed: "Не удалось отключить наблюдение. Попробуйте ещё раз.",
  },
  en: {
    eyebrow: "Private space",
    title: "My watches",
    lede: "Saved availability windows stay with your Telegram profile and are visible to the concierge only to handle your request.",
    empty: "No active watches yet.",
    any: "Any upcoming date",
    remove: "Remove",
    back: "Back to catalogue",
    telegram: "Sign in with Telegram or open the app from Telegram to see your watches.",
    open: "Open in Telegram",
    signin: "Sign in",
    emptyHint:
      "Open a profile and tap “Watch availability”: the concierge will tell you when a window opens.",
    loadError: "Could not load your watches. Check your connection and try again.",
    retry: "Try again",
    removeFailed: "Could not remove the watch. Please try again.",
  },
  ar: {
    eyebrow: "مساحة خاصة",
    title: "متابعاتي",
    lede: "تبقى مواعيد التوفّر المحفوظة مرتبطة بملفك في Telegram، ولا يراها الكونسيرج إلا لمعالجة طلبك.",
    empty: "لا توجد متابعات نشطة بعد.",
    any: "أي موعد قريب",
    remove: "إيقاف",
    back: "العودة إلى الكتالوج",
    telegram: "سجّل الدخول عبر Telegram أو افتح التطبيق من Telegram لرؤية متابعاتك.",
    open: "افتح في Telegram",
    signin: "تسجيل الدخول",
    emptyHint: "افتح ملفًا واضغط «متابعة التوفّر»: سيُبلغك الكونسيرج عندما يتوفّر موعد.",
    loadError: "تعذّر تحميل المتابعات. تحقّق من الاتصال وحاول مرة أخرى.",
    retry: "إعادة المحاولة",
    removeFailed: "تعذّر إيقاف المتابعة. حاول مرة أخرى.",
  },
} satisfies Record<LocaleCode, unknown>;

function WatchlistPage() {
  const { locale } = useI18n();
  const qc = useQueryClient();
  const nav = useNavigate();
  // Reached from a profile's availability panel: Telegram's native back.
  useAppBack(() => nav({ to: "/profiles" }));
  const [initData, setInitData] = useState("");
  // Until the launch data is read, show neither the "open from Telegram" hint
  // nor the empty state: inside the Mini App both would flash before the list.
  const [resolved, setResolved] = useState(false);
  useEffect(() => {
    let alive = true;
    void waitForInitData(1500).then((value) => {
      if (!alive) return;
      setInitData(value);
      setResolved(true);
    });
    return () => {
      alive = false;
    };
  }, []);
  const query = useQuery({
    queryKey: ["availability-watches"],
    queryFn: () => getMyAvailabilityWatches({ data: { initData } }),
    // The website asks with its Telegram sign-in session.
    enabled: resolved,
  });
  const signedOut = query.data?.ok === false && query.data.reason === "signin";
  const cancel = useMutation({
    mutationFn: (id: string) => cancelMyAvailabilityWatch({ data: { initData, id } }),
    onSuccess: () => {
      haptic.success();
      void qc.invalidateQueries({ queryKey: ["availability-watches"] });
    },
    onError: () => {
      haptic.error();
      toast.error(LABELS[locale].removeFailed);
    },
  });
  // Outside Telegram the page would be a dead end: offer the way in.
  const { data: botName } = useQuery({
    queryKey: ["bot-username"],
    queryFn: () => fetchBotUsername(),
    staleTime: Infinity,
    enabled: signedOut,
  });
  const labels = LABELS[locale];
  const watches = query.data?.ok ? query.data.watches : [];

  return (
    <section className="container-narrow pt-10 md:pt-20 pb-20">
      <p className="meta text-ink-muted">{labels.eyebrow}</p>
      <h1 className="mt-5 display-lg text-ink">{labels.title}</h1>
      <p className="mt-5 lede max-w-xl">{labels.lede}</p>
      {!resolved || query.isPending ? (
        <div className="mt-10 space-y-3" role="status" aria-busy="true">
          <div className="h-5 w-48 skeleton-luxe" aria-hidden="true" />
          <div className="h-3 w-64 max-w-full skeleton-luxe" aria-hidden="true" />
        </div>
      ) : query.isError && !query.data ? (
        <div className="mt-10 border border-line rounded-2xl bg-paper-2/40 p-6" role="alert">
          <p className="text-[0.9375rem] leading-relaxed text-ink-2 max-w-md">{labels.loadError}</p>
          <button
            type="button"
            onClick={() => {
              haptic.tap();
              void query.refetch();
            }}
            disabled={query.isFetching}
            className="btn-secondary btn-compact mt-5"
          >
            {labels.retry}
          </button>
        </div>
      ) : signedOut ? (
        <div className="relative mt-10 frame-inset border border-line bg-paper-2/40 p-6 md:p-8 [--frame-inset:6px]">
          <span className="grid h-11 w-11 place-items-center rounded-full border border-gold-line text-brand">
            <Bell className="h-4 w-4" strokeWidth={1.25} aria-hidden="true" />
          </span>
          <p className="mt-5 text-[0.9375rem] leading-relaxed text-ink-2 max-w-md">
            {labels.telegram}
          </p>
          <div className="mt-6 flex flex-wrap gap-3">
            <Link to="/me" onClick={() => haptic.tap()} className="btn-secondary">
              {labels.signin}
            </Link>
            {botName && (
              <button
                type="button"
                onClick={() => {
                  haptic.tap();
                  openExternal(`https://t.me/${botName}`);
                }}
                className="btn-primary"
              >
                {labels.open}
                <ArrowUpRight
                  className="h-4 w-4 rtl:-scale-x-100"
                  strokeWidth={1.5}
                  aria-hidden="true"
                />
              </button>
            )}
          </div>
        </div>
      ) : watches.length === 0 ? (
        <div className="mt-10 border-y border-line py-10 text-center">
          <span className="mx-auto grid h-11 w-11 place-items-center rounded-full border border-gold-line text-brand">
            <Bell className="h-4 w-4" strokeWidth={1.25} aria-hidden="true" />
          </span>
          <p className="mt-4 text-[0.9375rem] text-ink-2">{labels.empty}</p>
          <p className="mt-2 mx-auto max-w-sm text-[13px] leading-relaxed text-ink-muted">
            {labels.emptyHint}
          </p>
        </div>
      ) : (
        <ul className="mt-10 divide-y divide-line border-y border-line">
          {watches.map((watch) => (
            <li key={watch.id} className="flex items-center gap-4 py-5">
              <span className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-paper-2 text-brand">
                <Bell className="h-4 w-4" strokeWidth={1.5} />
              </span>
              <div className="min-w-0 flex-1">
                <Link
                  to="/profiles/$id"
                  params={{ id: watch.profileId }}
                  className="serif text-[1.375rem] text-ink hover:text-brand"
                >
                  {watch.profileName}
                </Link>
                <p className="mt-1 text-[12px] text-ink-muted">
                  {watch.requestedDay ? formatDay(watch.requestedDay, locale, true) : labels.any}
                </p>
              </div>
              <button
                type="button"
                aria-label={labels.remove}
                title={labels.remove}
                disabled={cancel.isPending}
                onClick={() => cancel.mutate(watch.id)}
                className="grid h-10 w-10 shrink-0 place-items-center text-ink-muted hover:text-ink"
              >
                <X className="h-4 w-4" strokeWidth={1.5} />
              </button>
            </li>
          ))}
        </ul>
      )}
      <Link to="/profiles" className="mt-10 inline-flex btn-secondary">
        {labels.back}
      </Link>
    </section>
  );
}
