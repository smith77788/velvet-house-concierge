import { useQuery } from "@tanstack/react-query";
import { adminControlTowerRecommendations } from "@/lib/control-tower.server";
import type { ControlTowerRecommendations } from "@/server/control-tower-recommendations";

const nf = new Intl.NumberFormat("ru-RU");
const pct = (part: number, whole: number) =>
  whole > 0 ? `${Math.round((part / whole) * 100)}%` : "—";

export function ControlTowerRecommendations({
  initData,
  days,
}: {
  initData: () => string;
  days: 7 | 30 | 90;
}) {
  const { data } = useQuery({
    queryKey: ["admin-control-tower-recommendations", days],
    queryFn: () => adminControlTowerRecommendations({ data: { initData: initData(), days } }),
    staleTime: 60_000,
  });
  if (!data) return null;
  return <RecommendationsView data={data} />;
}

function RecommendationsView({ data }: { data: ControlTowerRecommendations }) {
  return (
    <div className="space-y-6">
      <section className="rounded-2xl border border-line bg-card p-4">
        <h3 className="text-[0.75rem] font-medium text-ivory/55 mb-4">
          Рекомендации: почему анкета выше
        </h3>
        {data.profiles.length === 0 ? (
          <p className="text-[12.5px] text-ivory/60">Пока недостаточно сигналов.</p>
        ) : (
          <ul className="space-y-3">
            {data.profiles.map((profile) => (
              <li key={profile.profileId} className="border-s border-gold/40 ps-3">
                <div className="flex items-baseline justify-between gap-3">
                  <span className="truncate text-[12.5px] text-ivory">
                    {profile.rank}. {profile.name}
                  </span>
                  <span className="shrink-0 tabular-nums text-gold">{profile.score}</span>
                </div>
                <p className="mt-1 text-[11.5px] text-ivory/65">
                  {profile.explanations.join(" · ")} · уверенность: {profile.confidence}
                </p>
              </li>
            ))}
          </ul>
        )}
        <p className="mt-3 text-[11px] text-ivory/60">
          Рейтинг использует только просмотры и агрегированные этапы воронки, без гостевых
          идентификаторов.
        </p>
      </section>

      <section className="rounded-2xl border border-line bg-card p-4">
        <h3 className="text-[0.75rem] font-medium text-ivory/55 mb-4">Конверсия по городам</h3>
        {data.cities.length === 0 ? (
          <p className="text-[12.5px] text-ivory/60">Пока нет заявок по городам.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[31rem] text-[12px]">
              <thead>
                <tr className="text-[0.75rem] font-medium text-ivory/60">
                  <th className="text-start font-normal pb-2">Город</th>
                  <th className="text-end font-normal pb-2">Заявки</th>
                  <th className="text-end font-normal pb-2">Ответы</th>
                  <th className="text-end font-normal pb-2">Quote</th>
                  <th className="text-end font-normal pb-2">Оплата</th>
                  <th className="text-start font-normal pb-2 ps-3">Действие</th>
                </tr>
              </thead>
              <tbody>
                {data.cities.map((city) => (
                  <tr key={city.city} className="border-t border-gold/10">
                    <td className="py-2 pe-2 text-ivory">{city.city}</td>
                    <td className="py-2 text-end tabular-nums text-ivory">
                      {nf.format(city.signal.requests)}
                    </td>
                    <td className="py-2 text-end tabular-nums text-ivory/70">
                      {city.signal.answers} ({pct(city.signal.answers, city.signal.requests)})
                    </td>
                    <td className="py-2 text-end tabular-nums text-ivory/70">
                      {city.signal.quotes}
                    </td>
                    <td className="py-2 text-end tabular-nums text-gold">{city.signal.payments}</td>
                    <td className="py-2 ps-3 text-[11px] text-ivory/70">{city.recommendation}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section className="rounded-2xl border border-line bg-card p-4">
        <h3 className="text-[0.75rem] font-medium text-ivory/55 mb-4">Операционные alerts</h3>
        {data.alerts.length === 0 ? (
          <p className="text-[12.5px] text-ivory/60">Критичных отклонений не найдено.</p>
        ) : (
          <ul className="space-y-3">
            {data.alerts.map((alert) => (
              <li key={alert.code} className="border-s border-gold/40 ps-3">
                <div className="flex items-baseline justify-between gap-3">
                  <span className="text-[12.5px] text-ivory">{alert.title}</span>
                  <span className="shrink-0 text-[10px] uppercase tracking-wide text-gold">
                    {alert.severity}
                  </span>
                </div>
                <p className="mt-1 text-[11.5px] text-ivory/65">{alert.detail}</p>
                <p className="mt-1 text-[11px] text-ivory/50">Действие: {alert.action}</p>
              </li>
            ))}
          </ul>
        )}
        <p className="mt-3 text-[11px] text-ivory/60">
          Alerts строятся по агрегатам воронки и SLA, без показа гостевых идентификаторов.
        </p>
      </section>

      <section className="rounded-2xl border border-line bg-card p-4">
        <h3 className="text-[0.75rem] font-medium text-ivory/55 mb-4">Controlled A/B hooks</h3>
        {data.experiments.map((experiment) => (
          <div key={experiment.key} className="text-[12px] text-ivory/75">
            <div className="flex justify-between gap-3">
              <span>{experiment.key}</span>
              <span className="text-gold">{experiment.rolloutPercent}% treatment</span>
            </div>
            <p className="mt-1 text-[11px] text-ivory/60">
              {experiment.control} → {experiment.treatment}; assignment: {experiment.assignment};{" "}
              PII-safe: {experiment.piiSafe ? "да" : "нет"}.
            </p>
          </div>
        ))}
      </section>
    </div>
  );
}
