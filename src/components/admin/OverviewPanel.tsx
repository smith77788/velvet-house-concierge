// The admin's start page: a compact, permission-aware Today queue followed by
// the existing everyday actions and (for the owner) launch readiness.
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  Contact,
  Inbox,
  Plus,
  RefreshCw,
  Settings2,
  Type,
} from "lucide-react";
import { LaunchPanel } from "@/components/admin/LaunchPanel";
import { DomainPanel } from "@/components/admin/DomainPanel";
import { Badge, CARD, Empty } from "@/components/admin/ui";
import { todayQueue, type Attention, type Tab } from "@/components/admin/admin-shell-model";

export function OverviewPanel({
  counts,
  allowed,
  owner,
  initData,
  onGo,
  onNewProfile,
}: {
  counts: Attention;
  allowed: Set<Tab>;
  owner: boolean;
  initData: () => string;
  onGo: (tab: Tab) => void;
  onNewProfile: () => void;
}) {
  const sections = todayQueue(counts, allowed);
  const queueItems = sections.flatMap((section) => section.items);
  const waiting = queueItems.filter((item) => (item.count ?? 0) > 0);
  const loading = counts.loading || queueItems.some((item) => item.count === undefined);

  const actions: { tab: Tab; label: string; icon: typeof Plus; onClick?: () => void }[] = [
    { tab: "profiles", label: "Новая анкета", icon: Plus, onClick: onNewProfile },
    { tab: "leads", label: "Все заявки", icon: Inbox },
    { tab: "clients", label: "Найти клиента", icon: Contact },
    { tab: "settings", label: "Контакты и цены", icon: Settings2 },
    { tab: "texts", label: "Изменить текст на сайте", icon: Type },
  ];

  return (
    <div className="space-y-6">
      <section aria-labelledby="ov-today">
        <div className="flex flex-wrap items-end justify-between gap-2 mb-2.5">
          <div>
            <h3 id="ov-today" className="text-[0.8125rem] font-medium text-ink-2">
              Сегодня
            </h3>
            <p className="mt-0.5 text-[0.75rem] text-ink-muted">
              Очередь действий по данным админки
            </p>
          </div>
          {waiting.length > 0 && <Badge tone="brand">В работе: {waiting.length}</Badge>}
        </div>

        {counts.error && (
          <div
            className="mb-2.5 flex flex-wrap items-center gap-2 rounded-xl border border-amber-400/30 bg-amber-400/10 px-3 py-2.5 text-[0.8125rem] text-amber-200"
            role="alert"
          >
            <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span className="min-w-0 flex-1">Часть очереди не загрузилась.</span>
            <button
              type="button"
              className="inline-flex min-h-9 items-center gap-1.5 rounded-lg border border-amber-300/30 px-2.5 text-[0.75rem] font-medium hover:border-amber-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
              onClick={() => counts.refresh?.()}
            >
              <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" /> Повторить
            </button>
          </div>
        )}

        {sections.length === 0 ? (
          <Empty>Нет доступных действий для текущих прав.</Empty>
        ) : waiting.length === 0 && !loading && !counts.error ? (
          <div className={`${CARD} flex items-center gap-3 px-4 py-4`}>
            <CheckCircle2 className="w-5 h-5 text-emerald-400 shrink-0" aria-hidden="true" />
            <p className="text-[0.9375rem] text-ink">
              Очередь пуста — всё, что доступно вам, разобрано.
            </p>
          </div>
        ) : (
          <div className="space-y-4">
            {sections.map((section) => (
              <section key={section.id} aria-labelledby={`ov-group-${section.id}`}>
                <h4
                  id={`ov-group-${section.id}`}
                  className="mb-1.5 text-[0.6875rem] uppercase tracking-[0.14em] text-ink-muted"
                >
                  {section.label}
                </h4>
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                  {section.items.map((item) => {
                    const active = (item.count ?? 0) > 0;
                    return (
                      <button
                        key={item.id}
                        type="button"
                        onClick={() => onGo(item.tab)}
                        aria-label={`${item.label}: ${item.count ?? "загрузка"}. ${item.sla}`}
                        className={`${CARD} group flex min-h-[4.25rem] items-center gap-3 px-3.5 py-3 text-start transition-colors hover:border-gold-line focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand ${
                          active ? "border-gold-line bg-brand-tint" : ""
                        }`}
                      >
                        <span
                          className={`min-w-[2ch] font-serif text-[1.75rem] leading-none tabular-nums ${
                            active ? "text-brand-2" : "text-ink-muted"
                          }`}
                        >
                          {item.count ?? "—"}
                        </span>
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-[0.875rem] font-medium text-ink">
                            {item.label}
                          </span>
                          <span className="mt-0.5 block truncate text-[0.75rem] text-ink-muted">
                            {item.hint}
                          </span>
                        </span>
                        <span className="hidden shrink-0 text-end text-[0.6875rem] text-ink-muted sm:block">
                          <span className="block">SLA</span>
                          <span className="block text-ink-2">{item.sla}</span>
                        </span>
                        <ArrowRight
                          className="h-4 w-4 shrink-0 text-ink-muted group-hover:text-brand"
                          aria-hidden="true"
                        />
                      </button>
                    );
                  })}
                </div>
              </section>
            ))}
          </div>
        )}

        {loading && (
          <p className="mt-2 text-[0.75rem] text-ink-muted" role="status">
            Обновляем очередь…
          </p>
        )}
      </section>

      <section aria-labelledby="ov-actions">
        <h3 id="ov-actions" className="text-[0.8125rem] font-medium text-ink-2 mb-2.5">
          Быстрые действия
        </h3>
        <div className="flex flex-wrap gap-2">
          {actions
            .filter((a) => allowed.has(a.tab))
            .map((a, n) => (
              <button
                key={a.label}
                type="button"
                onClick={a.onClick ?? (() => onGo(a.tab))}
                className={`${n === 0 ? "btn-primary" : "btn-secondary"} btn-compact`}
              >
                <a.icon className="w-4 h-4" aria-hidden="true" /> {a.label}
              </button>
            ))}
        </div>
        {allowed.has("profiles") && counts.profilesPublished !== undefined && (
          <p className="mt-3 text-[0.8125rem] text-ink-muted">
            В каталоге: на сайте {counts.profilesPublished}
            {counts.profilesDrafts ? `, скрыто ${counts.profilesDrafts}` : ""}.{" "}
            <button
              type="button"
              className="text-brand-2 underline underline-offset-2"
              onClick={() => onGo("profiles")}
            >
              Открыть анкеты
            </button>
          </p>
        )}
      </section>

      {owner && <LaunchPanel initData={initData} />}
      {owner && <DomainPanel initData={initData} />}
    </div>
  );
}
