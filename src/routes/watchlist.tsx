import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { Bell, X } from "lucide-react";
import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { getMyAvailabilityWatches, cancelMyAvailabilityWatch } from "@/lib/watchlist.server";
import { haptic, useBackButton, waitForInitData } from "@/lib/telegram";
import { useI18n } from "@/lib/i18n";
import { formatDay } from "@/lib/calendar";
import { BRAND, localeFromSearch, type LocaleCode } from "@/lib/site";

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
    telegram: "Откройте приложение из Telegram, чтобы увидеть синхронизированные наблюдения.",
  },
  en: {
    eyebrow: "Private space",
    title: "My watches",
    lede: "Saved availability windows stay with your Telegram profile and are visible to the concierge only to handle your request.",
    empty: "No active watches yet.",
    any: "Any upcoming date",
    remove: "Remove",
    back: "Back to catalogue",
    telegram: "Open the app from Telegram to see your synchronised watches.",
  },
  ar: {
    eyebrow: "مساحة خاصة",
    title: "متابعاتي",
    lede: "تبقى مواعيد التوفّر المحفوظة مرتبطة بملفك في Telegram، ولا يراها الكونسيرج إلا لمعالجة طلبك.",
    empty: "لا توجد متابعات نشطة بعد.",
    any: "أي موعد قريب",
    remove: "إيقاف",
    back: "العودة إلى الكتالوج",
    telegram: "افتح التطبيق من Telegram لرؤية متابعاتك المتزامنة.",
  },
} satisfies Record<LocaleCode, unknown>;

function WatchlistPage() {
  const { locale } = useI18n();
  const qc = useQueryClient();
  const nav = useNavigate();
  // Reached from a profile's availability panel: Telegram's native back.
  useBackButton(() => nav({ to: "/profiles" }));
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
    enabled: !!initData,
  });
  const cancel = useMutation({
    mutationFn: (id: string) => cancelMyAvailabilityWatch({ data: { initData, id } }),
    onSuccess: () => {
      haptic.success();
      void qc.invalidateQueries({ queryKey: ["availability-watches"] });
    },
    onError: () => haptic.error(),
  });
  const labels = LABELS[locale];
  const watches = query.data?.ok ? query.data.watches : [];

  return (
    <section className="container-narrow pt-10 md:pt-20 pb-20">
      <p className="meta text-ink-muted">{labels.eyebrow}</p>
      <h1 className="mt-5 display-lg text-ink">{labels.title}</h1>
      <p className="mt-5 lede max-w-xl">{labels.lede}</p>
      {!resolved || (initData && query.isPending) ? (
        <div className="mt-10 space-y-3" role="status" aria-busy="true">
          <div className="h-5 w-48 skeleton-luxe" aria-hidden="true" />
          <div className="h-3 w-64 max-w-full skeleton-luxe" aria-hidden="true" />
        </div>
      ) : !initData ? (
        <p className="mt-10 border border-line p-5 text-[14px] leading-relaxed text-ink-muted">
          {labels.telegram}
        </p>
      ) : watches.length === 0 ? (
        <p className="mt-10 border-y border-line py-8 text-[14px] text-ink-muted">{labels.empty}</p>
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
