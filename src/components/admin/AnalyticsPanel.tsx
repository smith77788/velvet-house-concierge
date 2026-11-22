import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { adminAnalytics, adminManagerScores } from "@/lib/analytics.server";
import { adminInsights } from "@/lib/trust-tools.server";
import type { Insights } from "@/server/insights";
import { adminGiftStats } from "@/lib/gifts.server";
import type { GiftStats } from "@/server/gifts";
import { adminSourceReport } from "@/lib/sources.server";
import { adminBotEntryReport } from "@/lib/bot-entry.server";
import type { BotEntryReport } from "@/server/bot-entry-report";
import type { SourceRow } from "@/server/sources";
import { adminPlacementReport } from "@/lib/listings-admin.server";
import type { PlacementReport } from "@/server/listings";
import type { Analytics, DayRow } from "@/server/analytics";
import { haptic } from "@/lib/telegram";
import { adminDateDemand } from "@/lib/calendar.server";
import { formatDay } from "@/lib/calendar";
import type { DateDemandRow } from "@/server/calendar";
import { ControlTowerRecommendations } from "./ControlTowerRecommendations";
import {
  gridTotal,
  hourLabel,
  hoursShare,
  slowestHours,
  peakSlots,
  slotLabel,
  WEEKDAYS_RU,
  type DemandGrid,
  type HourResponse,
} from "@/lib/demand-heatmap";

type DateDemandData = { profiles: number; rows: DateDemandRow[] };

// Owner dashboard: how guests move from a profile to a request, which profiles
// and cities bring requests, and how fast managers pick them up. All numbers
// come from anonymous events and the leads table (src/server/analytics.ts).

type Days = 7 | 30 | 90;

const nf = new Intl.NumberFormat("ru-RU");
const pct = (part: number, whole: number) =>
  whole > 0 ? `${Math.round((part / whole) * 100)}%` : "—";
const delta = (current: number, previous: number) => {
  if (previous === 0) return current === 0 ? "—" : "новые";
  const value = Math.round(((current - previous) / previous) * 100);
  return `${value > 0 ? "+" : ""}${value}%`;
};

function minutesLabel(m: number | null): string {
  if (m == null) return "—";
  if (m < 60) return `${m} мин`;
  const h = Math.floor(m / 60);
  return h < 24 ? `${h} ч ${m % 60} мин` : `${Math.round(h / 24)} дн`;
}

export function AnalyticsPanel({ initData }: { initData: () => string }) {
  const [days, setDays] = useState<Days>(30);
  const { data, isLoading, error } = useQuery({
    queryKey: ["admin-analytics", days],
    queryFn: () => adminAnalytics({ data: { initData: initData(), days } }),
    staleTime: 60_000,
  });
  const { data: gifts } = useQuery({
    queryKey: ["admin-gift-stats", days],
    queryFn: () => adminGiftStats({ data: { initData: initData(), days } }),
    staleTime: 60_000,
  });
  const { data: sources } = useQuery({
    queryKey: ["admin-source-report", days],
    queryFn: () => adminSourceReport({ data: { initData: initData(), days } }),
    staleTime: 60_000,
  });
  const { data: botEntry } = useQuery({
    queryKey: ["admin-bot-entry", days],
    queryFn: () => adminBotEntryReport({ data: { initData: initData(), days } }),
    staleTime: 60_000,
  });
  const { data: demand } = useQuery({
    queryKey: ["admin-date-demand"],
    queryFn: () => adminDateDemand({ data: { initData: initData() } }),
    staleTime: 60_000,
  });
  const { data: placement } = useQuery({
    queryKey: ["admin-placement-report", days],
    queryFn: () => adminPlacementReport({ data: { initData: initData(), days } }),
    staleTime: 60_000,
  });

  return (
    <div className="space-y-6">
      <div className="flex gap-1.5" role="group" aria-label="Период">
        {([7, 30, 90] as const).map((d) => (
          <button
            key={d}
            type="button"
            aria-pressed={days === d}
            onClick={() => {
              haptic.select();
              setDays(d);
            }}
            className={`flex-1 py-2 text-[0.75rem] font-medium border transition-colors ${
              days === d ? "border-gold text-gold bg-gold/5" : "border-gold/20 text-ivory/60"
            }`}
          >
            {d} дней
          </button>
        ))}
      </div>

      <InsightsBlock initData={initData} days={days} />
      <ManagerScores initData={initData} days={days} />
      <ControlTowerRecommendations initData={initData} days={days} />

      {error ? (
        <p className="text-[13px] text-red-400">Не удалось загрузить аналитику.</p>
      ) : isLoading || !data ? (
        <p className="text-[13px] text-ivory/50">Загрузка…</p>
      ) : (
        <Report
          a={data}
          gifts={gifts}
          placement={placement}
          sources={sources}
          demand={demand}
          botEntry={botEntry}
        />
      )}
    </div>
  );
}

/** The owner's per-manager scoreboard: who answers, how fast, who closes. */
function ManagerScores({ initData, days }: { initData: () => string; days: Days }) {
  const { data } = useQuery({
    queryKey: ["admin-manager-scores", days],
    queryFn: () => adminManagerScores({ data: { initData: initData(), days } }),
    staleTime: 60_000,
  });
  if (!data || data.length === 0) return null;
  const speed = (m: number | null) =>
    m == null ? "—" : m < 60 ? `${m} мин` : `${Math.round(m / 60)} ч`;
  return (
    <section>
      <h3 className="text-[0.9375rem] font-medium text-ivory mb-1">Менеджеры</h3>
      <p className="text-[0.75rem] text-ivory/50 mb-2">
        Кто берёт заявки, как быстро отвечает и сколько доводит до встречи за период.
      </p>
      <div className="overflow-x-auto -mx-1 px-1">
        <table className="w-full text-[0.8125rem] border-collapse">
          <thead>
            <tr className="text-ivory/50 text-left">
              <th className="py-1.5 pe-2 font-medium">Менеджер</th>
              <th className="py-1.5 px-2 font-medium text-center" title="Ответов клиентам">
                Ответы
              </th>
              <th className="py-1.5 px-2 font-medium text-center" title="Взято заявок в работу">
                Взял
              </th>
              <th className="py-1.5 px-2 font-medium text-center" title="Медианное время ответа">
                Скорость
              </th>
              <th
                className="py-1.5 ps-2 font-medium text-center"
                title="Состоялось / не договорились"
              >
                ✓ / ✖
              </th>
            </tr>
          </thead>
          <tbody>
            {data.map((m) => (
              <tr key={m.name} className="border-t border-line">
                <td className="py-2 pe-2 text-ivory truncate max-w-[9rem]">{m.name}</td>
                <td className="py-2 px-2 text-center tabular-nums text-ivory/80">{m.replies}</td>
                <td className="py-2 px-2 text-center tabular-nums text-ivory/80">{m.taken}</td>
                <td className="py-2 px-2 text-center tabular-nums text-ivory/80">
                  {speed(m.medianMinutes)}
                </td>
                <td className="py-2 ps-2 text-center tabular-nums">
                  <span className="text-emerald-400">{m.won}</span>
                  <span className="text-ivory/40"> / </span>
                  <span className="text-rose-400">{m.lost}</span>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

function Report({
  a,
  gifts,
  placement: pl,
  sources,
  demand,
  botEntry,
}: {
  a: Analytics;
  gifts?: GiftStats;
  placement?: PlacementReport;
  sources?: SourceRow[];
  demand?: DateDemandData;
  botEntry?: BotEntryReport;
}) {
  const t = a.totals;
  const tiles = [
    { label: "Посетителей", value: nf.format(t.visits) },
    { label: "Заявок", value: nf.format(t.leads), accent: t.leads > 0 },
    { label: "Конверсия в заявку", value: pct(t.leads, t.visits) },
    { label: "Медиана ответа", value: minutesLabel(a.response.medianMinutes) },
  ];
  const funnel = [
    { label: "Открыли сайт или приложение", value: t.visits },
    { label: "Смотрели анкеты", value: t.profileVisits },
    { label: "Узнавали стоимость или открыли форму", value: t.priceVisits },
    { label: "Оставили заявку", value: t.leads },
  ];
  const funnelMax = Math.max(1, ...funnel.map((f) => f.value));
  const empty = t.visits === 0 && t.leads === 0;

  return (
    <>
      <div className="grid grid-cols-2 gap-2.5">
        {tiles.map((c) => (
          <div key={c.label} className="rounded-2xl border border-line bg-card p-3">
            <div className={`serif text-2xl tabular-nums ${c.accent ? "text-gold" : "text-ivory"}`}>
              {c.value}
            </div>
            <div className="text-[0.75rem] font-medium text-ivory/50 mt-1">{c.label}</div>
          </div>
        ))}
      </div>

      {empty && (
        <p className="text-[13px] text-ivory/60 leading-relaxed">
          Данных за этот период пока нет. Статистика начинает собираться с момента обновления:
          просмотры анкет, клики «Узнать стоимость» и заявки появятся здесь по мере визитов.
        </p>
      )}

      <Section title="Воронка">
        <ol className="space-y-3">
          {funnel.map((f, i) => (
            <li key={f.label}>
              <div className="flex items-baseline justify-between gap-3 text-[12.5px]">
                <span className="text-ivory/80">{f.label}</span>
                <span className="tabular-nums text-ivory">
                  {nf.format(f.value)}
                  {i > 0 && (
                    <span className="ms-2 text-ivory/60">{pct(f.value, funnel[i - 1].value)}</span>
                  )}
                </span>
              </div>
              <div className="mt-1.5 h-2 bg-ivory/5" aria-hidden="true">
                <div
                  className="h-full bg-gold rounded-e-[3px]"
                  style={{ width: `${(f.value / funnelMax) * 100}%` }}
                />
              </div>
            </li>
          ))}
        </ol>
        <p className="mt-3 text-[11px] text-ivory/60">
          Процент справа: какая доля дошла с предыдущего шага.
        </p>
      </Section>

      <Section title="Заявки по дням">
        <DayBars rows={a.daily} pick={(d) => d.leads} unit="заявок" />
      </Section>

      <Section title="Просмотры анкет по дням">
        <DayBars rows={a.daily} pick={(d) => d.views} unit="просмотров" />
      </Section>

      <Section title="Анкеты, которые приносят заявки">
        {a.profiles.length === 0 ? (
          <Empty />
        ) : (
          <table className="w-full text-[12.5px]">
            <thead>
              <tr className="text-[0.75rem] font-medium text-ivory/60">
                <th className="text-start font-normal pb-2">Анкета</th>
                <th className="text-end font-normal pb-2">Просм.</th>
                <th className="text-end font-normal pb-2">Цена</th>
                <th className="text-end font-normal pb-2">Заявки</th>
              </tr>
            </thead>
            <tbody>
              {a.profiles.map((p) => (
                <tr key={p.profileId} className="border-t border-gold/10">
                  <td className="py-2 pe-2 text-ivory truncate max-w-[9rem]">{p.name}</td>
                  <td className="py-2 text-end tabular-nums text-ivory/70">{p.views}</td>
                  <td className="py-2 text-end tabular-nums text-ivory/70">{p.priceClicks}</td>
                  <td className="py-2 text-end tabular-nums text-gold">{p.leads}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Section>

      <Section title="Анкеты с ценой и без">
        <PriceSplitTable split={a.priceSplit} />
      </Section>

      <Section title="Города в заявках">
        {a.cities.length === 0 ? (
          <Empty />
        ) : (
          <ul className="space-y-2.5">
            {a.cities.map((c) => (
              <li key={c.city}>
                <div className="flex justify-between text-[12.5px]">
                  <span className="text-ivory/80">{c.city}</span>
                  <span className="tabular-nums text-ivory">{c.leads}</span>
                </div>
                <div className="mt-1 h-1.5 bg-ivory/5" aria-hidden="true">
                  <div
                    className="h-full bg-gold rounded-e-[3px]"
                    style={{ width: `${(c.leads / a.cities[0].leads) * 100}%` }}
                  />
                </div>
              </li>
            ))}
          </ul>
        )}
      </Section>

      <Section title="Спрос на ближайшие 2 недели">
        {demand ? <DateDemand data={demand} /> : <Empty />}
      </Section>

      <Section title="Когда пишут гости">
        <DemandHeatmap grid={a.demandHours} response={a.responseByHour} />
      </Section>

      <Section title="Скорость менеджеров">
        <dl className="grid grid-cols-2 gap-y-2 text-[12.5px]">
          <dt className="text-ivory/60">Взяли в работу</dt>
          <dd className="text-end tabular-nums text-ivory">
            {a.response.taken} из {t.leads}
          </dd>
          <dt className="text-ivory/60">В течение часа</dt>
          <dd className="text-end tabular-nums text-ivory">
            {pct(a.response.within1h, a.response.taken)}
          </dd>
          <dt className="text-ivory/60">Медиана ответа</dt>
          <dd className="text-end tabular-nums text-ivory">
            {minutesLabel(a.response.medianMinutes)}
          </dd>
          <dt className="text-ivory/60">Закрыли: состоялись</dt>
          <dd className="text-end tabular-nums text-ivory">
            {a.outcomes.closed - a.outcomes.lost}
          </dd>
          <dt className="text-ivory/60">Закрыли: не договорились</dt>
          <dd className="text-end tabular-nums text-ivory">
            {a.outcomes.lost}
            <span className="ms-2 text-ivory/60">{pct(a.outcomes.lost, a.outcomes.closed)}</span>
          </dd>
        </dl>
        <p className="mt-3 text-[11px] text-ivory/60">
          Время от заявки до первой смены статуса. Считается для заявок с момента обновления.
        </p>
      </Section>

      <Section title="Закрытый каталог">
        {!a.catalogue.available ? (
          <Empty />
        ) : (
          <dl className="grid grid-cols-2 gap-y-2 text-[12.5px]">
            <dt className="text-ivory/60">Stars за период</dt>
            <dd className="text-end tabular-nums text-gold">{nf.format(a.catalogue.stars)}</dd>
            <dt className="text-ivory/60">Платных покупок</dt>
            <dd className="text-end tabular-nums text-ivory">{a.catalogue.payments}</dd>
            <dt className="text-ivory/60">Активных доступов</dt>
            <dd className="text-end tabular-nums text-ivory">{a.catalogue.activeAccess}</dd>
            <dt className="text-ivory/60">Ручные заявки в очереди</dt>
            <dd
              className={`text-end tabular-nums ${a.catalogue.pendingManualOrders ? "text-gold" : "text-ivory"}`}
            >
              {a.catalogue.pendingManualOrders}
            </dd>
          </dl>
        )}
        <p className="mt-3 text-[11px] text-ivory/60">
          Stars считаются за выбранный период, активные доступы и очередь — на текущий момент.
        </p>
      </Section>

      <Section title="Размещение анкет моделями и агентствами">
        {!pl?.available ? (
          <Empty />
        ) : (
          <dl className="grid grid-cols-2 gap-y-2 text-[12.5px]">
            <dt className="text-ivory/60">Stars за период</dt>
            <dd className="text-end tabular-nums text-gold">{nf.format(pl.stars)}</dd>
            <dt className="text-ivory/60">Оплат размещения / топа</dt>
            <dd className="text-end tabular-nums text-ivory">
              {pl.placePayments} / {pl.topPayments}
            </dd>
            <dt className="text-ivory/60">Новых анкет</dt>
            <dd className="text-end tabular-nums text-ivory">{pl.submitted}</dd>
            <dt className="text-ivory/60">Ждут модерации</dt>
            <dd className={`text-end tabular-nums ${pl.pending ? "text-gold" : "text-ivory"}`}>
              {pl.pending}
            </dd>
            <dt className="text-ivory/60">Одобрены, но не оплачены</dt>
            <dd
              className={`text-end tabular-nums ${pl.awaitingPayment ? "text-gold" : "text-ivory"}`}
            >
              {pl.awaitingPayment}
            </dd>
            <dt className="text-ivory/60">Опубликовано / в топе</dt>
            <dd className="text-end tabular-nums text-ivory">
              {pl.live} / {pl.inTop}
            </dd>
            <dt className="text-ivory/60">Заявок на их анкеты</dt>
            <dd className="text-end tabular-nums text-gold">{pl.requests}</dd>
          </dl>
        )}
        <p className="mt-3 text-[11px] text-ivory/60">
          Stars, оплаты, новые анкеты и заявки считаются за период, остальное на текущий момент.
          «Одобрены, но не оплачены» означает деньги, которые ещё можно получить: бот сам напоминает
          об оплате, менеджер может написать вручную.
        </p>
      </Section>

      <Section title="Подарки">
        {!gifts?.available ? (
          <Empty />
        ) : (
          <dl className="grid grid-cols-2 gap-y-2 text-[12.5px]">
            <dt className="text-ivory/60">Куплено подарков</dt>
            <dd className="text-end tabular-nums text-ivory">{gifts.sold}</dd>
            <dt className="text-ivory/60">Stars с подарков</dt>
            <dd className="text-end tabular-nums text-gold">{nf.format(gifts.stars)}</dd>
            <dt className="text-ivory/60">Подарков открыто</dt>
            <dd className="text-end tabular-nums text-ivory">{gifts.giftsRedeemed}</dd>
          </dl>
        )}
        <p className="mt-3 text-[11px] text-ivory/60">
          Новые гости, пришедшие по анонимным подаркам от уже платящих гостей.
        </p>
      </Section>

      <Section title="Откуда посетители">
        <dl className="grid grid-cols-2 gap-y-2 text-[12.5px]">
          <dt className="text-ivory/60">Через Telegram</dt>
          <dd className="text-end tabular-nums text-ivory">
            {a.sources.tg} ({pct(a.sources.tg, a.sources.tg + a.sources.web)})
          </dd>
          <dt className="text-ivory/60">Через сайт</dt>
          <dd className="text-end tabular-nums text-ivory">
            {a.sources.web} ({pct(a.sources.web, a.sources.tg + a.sources.web)})
          </dd>
        </dl>
      </Section>

      <Section title="Из бота в приложение">
        {!botEntry?.started ? (
          <Empty />
        ) : (
          <dl className="grid grid-cols-[1fr_auto] gap-x-3 gap-y-2 text-[12.5px]">
            <dt className="text-ivory/60">Запустили бота</dt>
            <dd className="text-end tabular-nums text-ivory">{botEntry.started}</dd>
            <dt className="text-ivory/60">Из них открыли приложение</dt>
            <dd className="text-end tabular-nums text-ivory">
              {botEntry.openedApp} ({pct(botEntry.openedApp, botEntry.started)})
            </dd>
            <dt className="text-ivory/60">Из них оставили заявку</dt>
            <dd className="text-end tabular-nums text-ivory">
              {botEntry.requested} ({pct(botEntry.requested, botEntry.started)})
            </dd>
            <dt className="text-ivory/60">Нажали «✅ Подходит» под ответом менеджера</dt>
            <dd className="text-end tabular-nums text-ivory">{botEntry.agreed}</dd>
          </dl>
        )}
        <p className="mt-3 text-[11px] text-ivory/60">
          Если приложение открывает меньше половины запустивших бота, проверьте приветствие и
          закреплённую кнопку каталога.
        </p>
      </Section>

      <Section title="Откуда пришли люди в бот">
        {!sources?.length ? (
          <Empty />
        ) : (
          <div className="space-y-2 text-[12.5px]">
            {sources.slice(0, 15).map((r) => (
              <div key={r.label} className="flex justify-between gap-3">
                <span className={r.own ? "text-gold" : "text-ivory/60"}>{r.label}</span>
                <span className="tabular-nums text-ivory text-end">
                  {r.people} чел. · заявки {r.requested} ({pct(r.requested, r.people)}) · оплатили{" "}
                  {r.paid}
                </span>
              </div>
            ))}
          </div>
        )}
        <p className="mt-3 text-[11px] text-ivory/60">
          Золотым отмечены ваши рекламные ссылки. Новую ссылку для канала или рекламы выдаёт бот
          командой /sources new название. Платите повторно только тем, кто приводит заявки.
        </p>
      </Section>

      <p className="text-[11px] text-ivory/60 leading-relaxed">
        Статистика анонимна: не хранятся IP-адреса, имена и Telegram ID посетителей. Посещение
        определяется случайным номером, который живёт в браузере до закрытия вкладки.
      </p>
    </>
  );
}

function PriceSplitTable({ split }: { split: Analytics["priceSplit"] }) {
  const rows = [
    { label: "С ценой", side: split.priced },
    { label: "Без цены", side: split.unpriced },
  ];
  if (rows.every((r) => r.side.profiles === 0)) return <Empty />;
  const rate = (s: Analytics["priceSplit"]["priced"]) => (s.views > 0 ? s.leads / s.views : null);
  const priced = rate(split.priced);
  const unpriced = rate(split.unpriced);
  const verdict =
    priced == null || unpriced == null || split.priced.views < 20 || split.unpriced.views < 20
      ? "Сравнение станет надёжным, когда у каждой группы наберётся хотя бы 20 просмотров."
      : priced > unpriced
        ? `Анкеты с ценой приводят к заявке в ${(priced / Math.max(unpriced, 0.0001)).toFixed(1)} раза чаще. Заполните «Ориентир цены» в остальных анкетах.`
        : "Пока анкеты без цены приводят к заявкам не хуже. Следите за цифрами дальше.";
  return (
    <>
      <table className="w-full text-[12.5px]">
        <thead>
          <tr className="text-[0.75rem] font-medium text-ivory/60">
            <th className="text-start font-normal pb-2">Группа</th>
            <th className="text-end font-normal pb-2">Анкет</th>
            <th className="text-end font-normal pb-2">Просм.</th>
            <th className="text-end font-normal pb-2">Заявки</th>
            <th className="text-end font-normal pb-2">Конв.</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.label} className="border-t border-gold/10">
              <td className="py-2 pe-2 text-ivory">{r.label}</td>
              <td className="py-2 text-end tabular-nums text-ivory/70">{r.side.profiles}</td>
              <td className="py-2 text-end tabular-nums text-ivory/70">{r.side.views}</td>
              <td className="py-2 text-end tabular-nums text-gold">{r.side.leads}</td>
              <td className="py-2 text-end tabular-nums text-ivory">
                {pct(r.side.leads, r.side.views)}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="mt-3 text-[11px] text-ivory/60 leading-relaxed">{verdict}</p>
    </>
  );
}

/** Requests per upcoming date against how many public profiles are booked. */
function DateDemand({ data }: { data: DateDemandData }) {
  const { profiles, rows } = data;
  const max = Math.max(1, ...rows.map((r) => r.requests));
  // Tight: guests asked for the day and at most one public profile is still free.
  const tight = rows.filter((r) => r.requests > 0 && profiles - r.busy <= Math.max(1, r.requests));
  return (
    <>
      <ul className="space-y-2">
        {rows.map((r) => {
          const free = Math.max(0, profiles - r.busy);
          const hot = tight.includes(r);
          return (
            <li key={r.day} className="grid grid-cols-[6.5rem_1fr_auto] items-center gap-3">
              <span className={`text-[12.5px] ${hot ? "text-gold" : "text-ivory/80"}`}>
                {formatDay(r.day, "ru", true)}
              </span>
              <div className="h-1.5 bg-ivory/5" aria-hidden="true">
                {r.requests > 0 && (
                  <div
                    className="h-full bg-gold rounded-e-[3px]"
                    style={{ width: `${(r.requests / max) * 100}%` }}
                  />
                )}
              </div>
              <span className="text-[12px] tabular-nums text-ivory/70 whitespace-nowrap">
                {r.requests} заяв. · свободно {free}
                {profiles > 0 ? ` из ${profiles}` : ""}
              </span>
            </li>
          );
        })}
      </ul>
      <p className="mt-3 text-[11px] text-ivory/60">
        {tight.length > 0
          ? `Мало свободных анкет на ${tight.map((r) => formatDay(r.day, "ru")).join(", ")}: на эти дни есть заявки. Проверьте календари или подключите ещё анкеты.`
          : "Заявки с датой и сколько открытых анкет свободно в этот день по календарям."}
      </p>
    </>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="rounded-2xl border border-line bg-card p-4">
      <h3 className="text-[0.75rem] font-medium text-ivory/55 mb-4">{title}</h3>
      {children}
    </section>
  );
}

function Empty() {
  return <p className="text-[12.5px] text-ivory/60">Пока нет данных.</p>;
}

const shortDay = (iso: string) => {
  const [, m, d] = iso.split("-");
  return `${Number(d)}.${m}`;
};

/** Single-series column chart: one bar per day, baseline-anchored, hover shows the value. */
function DayBars({
  rows,
  pick,
  unit,
}: {
  rows: DayRow[];
  pick: (d: DayRow) => number;
  unit: string;
}) {
  const [hover, setHover] = useState<number | null>(null);
  const max = Math.max(1, ...rows.map(pick));
  const total = rows.reduce((s, d) => s + pick(d), 0);
  const shown = hover != null ? rows[hover] : null;
  return (
    <div>
      <div className="flex items-baseline justify-between text-[12px] mb-2 min-h-5">
        <span className="text-ivory/60">{shown ? shortDay(shown.day) : `Всего за период`}</span>
        <span className="tabular-nums text-ivory">
          {nf.format(shown ? pick(shown) : total)} {unit}
        </span>
      </div>
      <div
        className="flex items-end gap-[2px] h-24 border-b border-ivory/15"
        onMouseLeave={() => setHover(null)}
        role="img"
        aria-label={`${unit}: ${rows.map((d) => `${shortDay(d.day)} — ${pick(d)}`).join(", ")}`}
      >
        {rows.map((d, i) => {
          const v = pick(d);
          return (
            <div
              key={d.day}
              className="flex-1 h-full flex items-end cursor-default"
              onMouseEnter={() => setHover(i)}
              onTouchStart={() => setHover(i)}
            >
              <div
                className={`w-full rounded-t-[3px] transition-colors ${
                  hover === i ? "bg-ivory" : "bg-gold"
                }`}
                style={{ height: v ? `${Math.max(4, (v / max) * 100)}%` : 0 }}
              />
            </div>
          );
        })}
      </div>
      {rows.length > 0 && (
        <div className="flex justify-between mt-1.5 text-[10px] text-ivory/60 tabular-nums">
          <span>{shortDay(rows[0].day)}</span>
          <span>{shortDay(rows[rows.length - 1].day)}</span>
        </div>
      )}
    </div>
  );
}

/**
 * The owner's view of the whole business: from a profile view to money, reply
 * time per manager, returning guests, which profiles convert, how guests pay
 * and how much of the catalogue is verified.
 */
function InsightsBlock({ initData, days }: { initData: () => string; days: number }) {
  const { data } = useQuery({
    queryKey: ["admin-insights", days],
    queryFn: () => adminInsights({ data: { initData: initData(), days } }),
    staleTime: 60_000,
  });
  if (!data) return null;
  return <InsightsView i={data} />;
}

function InsightsView({ i }: { i: Insights }) {
  const steps = [
    { label: "Смотрели анкеты", value: i.funnel.visitors },
    { label: "Оставили заявку", value: i.funnel.leads },
    { label: "Менеджер ответил", value: i.funnel.answered },
    { label: "Получили расчёт", value: i.funnel.quotes },
    { label: "Подтвердили оплату заявки", value: i.funnel.requestPayments },
  ];
  const max = Math.max(1, ...steps.map((s) => s.value));
  const tr = i.trust;
  const share = (n: number) => pct(n, tr.published);
  return (
    <>
      <Section title="Путь гостя: от просмотра до оплаты">
        <ol className="space-y-3">
          {steps.map((s, idx) => (
            <li key={s.label}>
              <div className="flex items-baseline justify-between gap-3 text-[12.5px]">
                <span className="text-ivory/80">{s.label}</span>
                <span className="tabular-nums text-ivory">
                  {nf.format(s.value)}
                  {idx > 0 && idx < 4 && (
                    <span className="ms-2 text-ivory/60">{pct(s.value, steps[idx - 1].value)}</span>
                  )}
                </span>
              </div>
              <div className="mt-1.5 h-2 bg-ivory/5" aria-hidden="true">
                <div
                  className="h-full bg-gold rounded-e-[3px]"
                  style={{ width: `${(s.value / max) * 100}%` }}
                />
              </div>
            </li>
          ))}
        </ol>
        <p className="mt-3 text-[11px] text-ivory/60">
          «Расчёт» и «оплата» считаются по событиям комнаты запроса. Заявки, пришедшие до её
          включения, остаются в заявках, но расчётом не считаются.
        </p>
      </Section>

      <Section title="Что требует внимания">
        {i.alerts.length === 0 ? (
          <p className="text-[12.5px] text-ivory/60">Критичных сигналов за период нет.</p>
        ) : (
          <ul className="space-y-3">
            {i.alerts.map((alert) => (
              <li key={alert.code} className="border-s border-gold/40 ps-3">
                <div
                  className={`text-[12.5px] font-medium ${
                    alert.severity === "critical"
                      ? "text-red-300"
                      : alert.severity === "warning"
                        ? "text-amber-300"
                        : "text-gold"
                  }`}
                >
                  {alert.title}
                </div>
                <p className="mt-1 text-[11.5px] text-ivory/65">{alert.detail}</p>
                <p className="mt-1 text-[11.5px] text-ivory/85">Действие: {alert.action}</p>
              </li>
            ))}
          </ul>
        )}
        <p className="mt-3 text-[11px] text-ivory/60">
          Сигналы агрегированы по периоду и не содержат Telegram ID, контактов или текста чатов.
        </p>
      </Section>

      <Section title="Сравнение с предыдущим периодом">
        <p className="mb-3 text-[11px] text-ivory/60">
          Текущий и предыдущий отрезки одинаковой длины по календарю.
        </p>
        <table className="w-full text-[12px]">
          <thead>
            <tr className="text-[0.75rem] font-medium text-ivory/60">
              <th className="text-start font-normal pb-2">Шаг</th>
              <th className="text-end font-normal pb-2">Сейчас</th>
              <th className="text-end font-normal pb-2">Ранее</th>
              <th className="text-end font-normal pb-2">Изменение</th>
            </tr>
          </thead>
          <tbody>
            {[
              ["Просмотры", i.cohorts.current.visitors, i.cohorts.previous.visitors],
              ["Заявки", i.cohorts.current.leads, i.cohorts.previous.leads],
              ["Ответы", i.cohorts.current.answered, i.cohorts.previous.answered],
              ["Расчёт", i.cohorts.current.quotes, i.cohorts.previous.quotes],
              [
                "Оплата заявки",
                i.cohorts.current.requestPayments,
                i.cohorts.previous.requestPayments,
              ],
              [
                "Оплата каталога",
                i.cohorts.current.cataloguePayments,
                i.cohorts.previous.cataloguePayments,
              ],
            ].map(([label, current, previous]) => (
              <tr key={String(label)} className="border-t border-gold/10">
                <td className="py-2 text-ivory/80">{label}</td>
                <td className="py-2 text-end tabular-nums text-ivory">
                  {nf.format(Number(current))}
                </td>
                <td className="py-2 text-end tabular-nums text-ivory/60">
                  {nf.format(Number(previous))}
                </td>
                <td className="py-2 text-end tabular-nums text-gold">
                  {delta(Number(current), Number(previous))}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </Section>

      <div className="grid grid-cols-2 gap-2.5">
        <Tile label="Гостей с заявками" value={nf.format(i.guests.withRequests)} />
        <Tile
          label="Вернулись снова"
          value={`${nf.format(i.retention.returning)} · ${pct(i.retention.returning, i.retention.withRequests)}`}
          accent={i.guests.returning > 0}
        />
        <Tile
          label="Оплат звёздами"
          value={`${nf.format(i.payments.stars)}${i.payments.starsSum ? ` · ${nf.format(i.payments.starsSum)} ⭐` : ""}`}
        />
        <Tile
          label="Криптой / переводом"
          value={`${nf.format(i.payments.crypto)} / ${nf.format(i.payments.manual)}`}
        />
        <Tile
          label="Возвраты каталога"
          value={`${nf.format(i.payments.refunds)}${i.payments.refundedStars ? ` · ${nf.format(i.payments.refundedStars)} ⭐` : ""}`}
          accent={i.payments.refunds > 0}
        />
      </div>

      <Section title="Операционная скорость и удержание">
        <dl className="grid grid-cols-2 gap-y-2 text-[12.5px]">
          <dt className="text-ivory/60">Медиана первого ответа</dt>
          <dd className="text-end tabular-nums text-ivory">
            {minutesLabel(i.latency.medianMinutes)}
          </dd>
          <dt className="text-ivory/60">P90 первого ответа</dt>
          <dd className="text-end tabular-nums text-ivory">{minutesLabel(i.latency.p90Minutes)}</dd>
          <dt className="text-ivory/60">Ответили в течение часа</dt>
          <dd className="text-end tabular-nums text-ivory">
            {pct(i.latency.within1h, i.latency.sample)}
          </dd>
          <dt className="text-ivory/60">Повторный гость с заявкой</dt>
          <dd className="text-end tabular-nums text-ivory">
            {pct(i.retention.returning, i.retention.withRequests)}
          </dd>
        </dl>
        <p className="mt-3 text-[11px] text-ivory/60">
          Ответ считается по первой смене статуса. Telegram ID и тексты переписок в метрики не
          попадают.
        </p>
      </Section>

      <Section title="Скорость ответа по менеджерам">
        {i.managers.length === 0 ? (
          <Empty />
        ) : (
          <table className="w-full text-[12.5px]">
            <thead>
              <tr className="text-[0.75rem] font-medium text-ivory/60">
                <th className="text-start font-normal pb-2">Менеджер</th>
                <th className="text-end font-normal pb-2">Заявок</th>
                <th className="text-end font-normal pb-2">Медиана ответа</th>
              </tr>
            </thead>
            <tbody>
              {i.managers.map((m) => (
                <tr key={m.actor} className="border-t border-gold/10">
                  <td className="py-2 pe-2 text-ivory truncate max-w-[10rem]">{m.actor}</td>
                  <td className="py-2 text-end tabular-nums text-ivory/70">{m.taken}</td>
                  <td className="py-2 text-end tabular-nums text-gold">
                    {minutesLabel(m.medianMinutes)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        <p className="mt-3 text-[11px] text-ivory/60">
          Время от заявки до первой смены статуса. Имя менеджера записывается с этого обновления.
        </p>
      </Section>

      <Section title="Конверсия анкет">
        {i.converting.length === 0 && i.stuck.length === 0 ? (
          <Empty />
        ) : (
          <div className="space-y-4">
            {i.converting.length > 0 && (
              <ProfileList
                title="Лучше всего превращают просмотры в заявки"
                rows={i.converting}
                tone="text-gold"
              />
            )}
            {i.stuck.length > 0 && (
              <ProfileList
                title="Много просмотров, ни одной заявки: стоит обновить фото, описание или цену"
                rows={i.stuck}
                tone="text-amber-300"
              />
            )}
          </div>
        )}
      </Section>

      <Section title="Drill-down анкет">
        {i.profileDrilldown.length === 0 ? (
          <Empty />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[34rem] text-[12px]">
              <thead>
                <tr className="text-[0.75rem] font-medium text-ivory/60">
                  <th className="text-start font-normal pb-2">Анкета</th>
                  <th className="text-end font-normal pb-2">Просм.</th>
                  <th className="text-end font-normal pb-2">Заявки</th>
                  <th className="text-end font-normal pb-2">Ответы</th>
                  <th className="text-end font-normal pb-2">Расчёт</th>
                  <th className="text-end font-normal pb-2">Оплата</th>
                </tr>
              </thead>
              <tbody>
                {i.profileDrilldown.map((profile) => (
                  <tr key={profile.profileId} className="border-t border-gold/10">
                    <td className="py-2 pe-2 max-w-[9rem] truncate text-ivory">{profile.name}</td>
                    <td className="py-2 text-end tabular-nums text-ivory/70">{profile.views}</td>
                    <td className="py-2 text-end tabular-nums text-ivory">
                      {profile.leads}{" "}
                      <span className="text-ivory/50">({pct(profile.leads, profile.views)})</span>
                    </td>
                    <td className="py-2 text-end tabular-nums text-ivory/70">
                      {profile.answered}{" "}
                      <span className="text-ivory/50">
                        ({pct(profile.answered, profile.leads)})
                      </span>
                    </td>
                    <td className="py-2 text-end tabular-nums text-ivory/70">
                      {profile.quotes}{" "}
                      <span className="text-ivory/50">({pct(profile.quotes, profile.leads)})</span>
                    </td>
                    <td className="py-2 text-end tabular-nums text-gold">
                      {profile.payments}{" "}
                      <span className="text-ivory/50">
                        ({pct(profile.payments, profile.leads)})
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <p className="mt-3 text-[11px] text-ivory/60">
          Показываются только агрегированные события по первым 12 анкетам; личности гостей не
          участвуют в расчёте.
        </p>
      </Section>

      <Section title="Drill-down городов">
        {i.cities.length === 0 ? (
          <Empty />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[31rem] text-[12px]">
              <thead>
                <tr className="text-[0.75rem] font-medium text-ivory/60">
                  <th className="text-start font-normal pb-2">Город</th>
                  <th className="text-end font-normal pb-2">Заявки</th>
                  <th className="text-end font-normal pb-2">Ответы</th>
                  <th className="text-end font-normal pb-2">Расчёт</th>
                  <th className="text-end font-normal pb-2">Оплата</th>
                  <th className="text-end font-normal pb-2">Медиана</th>
                </tr>
              </thead>
              <tbody>
                {i.cities.map((city) => (
                  <tr key={city.city} className="border-t border-gold/10">
                    <td className="py-2 pe-2 text-ivory">{city.city}</td>
                    <td className="py-2 text-end tabular-nums text-ivory">{city.leads}</td>
                    <td className="py-2 text-end tabular-nums text-ivory/70">
                      {city.answered}{" "}
                      <span className="text-ivory/50">({pct(city.answered, city.leads)})</span>
                    </td>
                    <td className="py-2 text-end tabular-nums text-ivory/70">{city.quotes}</td>
                    <td className="py-2 text-end tabular-nums text-gold">{city.payments}</td>
                    <td className="py-2 text-end tabular-nums text-ivory/70">
                      {minutesLabel(city.medianResponseMinutes)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <p className="mt-3 text-[11px] text-ivory/60">
          Города показываются только как агрегированные категории; контакты, Telegram ID и тексты
          заявок исключены.
        </p>
      </Section>

      <Section title="Доверие к каталогу">
        <ul className="space-y-2 text-[12.5px]">
          <TrustRow
            label="Возраст 18+ подтверждён"
            value={`${tr.ageChecked} из ${tr.published} · ${share(tr.ageChecked)}`}
            warn={tr.ageChecked < tr.published}
          />
          <TrustRow
            label="Согласие на публикацию"
            value={`${tr.consent} из ${tr.published} · ${share(tr.consent)}`}
            warn={tr.consent < tr.published}
          />
          <TrustRow
            label="Свежая видеопроверка (30 дней)"
            value={`${tr.videoFresh} из ${tr.published} · ${share(tr.videoFresh)}`}
          />
          <TrustRow
            label="Совпадения фото между анкетами"
            value={nf.format(tr.photoMatches)}
            warn={tr.photoMatches > 0}
          />
          <TrustRow
            label="Ждут решения: видео / фото от моделей"
            value={`${tr.pendingVideo} / ${tr.pendingPhotos}`}
            warn={tr.pendingVideo + tr.pendingPhotos > 0}
          />
        </ul>
        <p className="mt-3 text-[11px] text-ivory/60">Разобрать: вкладка «Доверие».</p>
      </Section>
    </>
  );
}

function Tile({ label, value, accent }: { label: string; value: string; accent?: boolean }) {
  return (
    <div className="rounded-2xl border border-line bg-card p-3">
      <div className={`serif text-xl tabular-nums ${accent ? "text-gold" : "text-ivory"}`}>
        {value}
      </div>
      <div className="text-[0.75rem] font-medium text-ivory/50 mt-1">{label}</div>
    </div>
  );
}

function TrustRow({ label, value, warn }: { label: string; value: string; warn?: boolean }) {
  return (
    <li className="flex items-baseline justify-between gap-3">
      <span className="text-ivory/80">{label}</span>
      <span className={`tabular-nums ${warn ? "text-amber-300" : "text-ivory"}`}>{value}</span>
    </li>
  );
}

function ProfileList({
  title,
  rows,
  tone,
}: {
  title: string;
  rows: Insights["converting"];
  tone: string;
}) {
  return (
    <div>
      <p className="text-[12px] text-ivory/70 mb-2">{title}</p>
      <ul className="space-y-1.5 text-[12.5px]">
        {rows.map((r) => (
          <li key={r.profileId} className="flex items-baseline justify-between gap-3">
            <span className="truncate text-ivory">{r.name}</span>
            <span className={`shrink-0 tabular-nums ${tone}`}>
              {r.leads} заяв. · {r.answered} отв. · {r.quotes} расч. · {r.payments} опл.
              <span className="ms-1 text-ivory/60">({pct(r.leads, r.views)})</span>
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}

/**
 * Requests by weekday × hour (agency time): when a manager must be on duty,
 * whether a night shift pays off, when to publish posts and run ads.
 */
function DemandHeatmap({
  grid,
  response,
}: {
  grid: DemandGrid | undefined;
  response: HourResponse[] | undefined;
}) {
  const total = grid ? gridTotal(grid) : 0;
  if (!grid || total === 0) return <Empty />;
  const max = Math.max(...grid.flat());
  const peaks = peakSlots(grid);
  const night = hoursShare(grid, 0, 9);
  const slow = slowestHours(response ?? []);
  return (
    <div>
      <div className="overflow-x-auto">
        <table
          className="border-separate border-spacing-[2px] text-[10px] text-ivory/60"
          aria-label="Заявки по дням недели и часам"
        >
          <thead>
            <tr>
              <th />
              {Array.from({ length: 24 }, (_, h) => (
                <th key={h} scope="col" className="font-normal tabular-nums w-4">
                  {h % 3 === 0 ? h : ""}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {grid.map((row, d) => (
              <tr key={d}>
                <th scope="row" className="pe-1 font-normal text-start">
                  {WEEKDAYS_RU[d]}
                </th>
                {row.map((n, h) => (
                  <td
                    key={h}
                    title={`${WEEKDAYS_RU[d]} ${String(h).padStart(2, "0")}:00 — ${n}`}
                    className="h-4 w-4 rounded-[2px] bg-ivory/5"
                    style={
                      n
                        ? {
                            background: `color-mix(in srgb, var(--gold) ${Math.round(15 + (85 * n) / max)}%, transparent)`,
                          }
                        : undefined
                    }
                  >
                    <span className="sr-only">{n}</span>
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <dl className="mt-3 grid grid-cols-2 gap-y-2 text-[12.5px]">
        <dt className="text-ivory/60">Пиковые окна</dt>
        <dd className="text-end text-ivory">
          {peaks.map((p) => (
            <span key={`${p.day}-${p.from}`} className="block tabular-nums">
              {slotLabel(p)} · {p.n}
            </span>
          ))}
        </dd>
        <dt className="text-ivory/60">Ночью (00:00–09:00)</dt>
        <dd className="text-end tabular-nums text-ivory">{Math.round(night * 100)}%</dd>
        {slow.length > 0 && (
          <>
            <dt className="text-ivory/60">Дольше всего ждут ответа</dt>
            <dd className="text-end text-ivory">
              {slow.map((r) => (
                <span key={r.hour} className="block tabular-nums">
                  {hourLabel(r.hour)} · {minutesLabel(r.medianMinutes)}
                </span>
              ))}
            </dd>
          </>
        )}
      </dl>
      <p className="mt-3 text-[11px] text-ivory/60">
        Время по Москве. В пиковые окна менеджер должен быть на связи; большая доля ночных заявок
        значит, что ночная смена окупится. «Дольше всего ждут» — медиана до первого ответа по часу,
        когда пришла заявка (от 3 заявок в часе).
      </p>
    </div>
  );
}
