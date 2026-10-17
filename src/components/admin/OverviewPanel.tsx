// The admin's start page: what waits for an answer, one tap to the section
// that handles it, the everyday actions and (for the owner) launch readiness.
import { ArrowRight, CheckCircle2, Contact, Inbox, Plus, Settings2, Type } from "lucide-react";
import { LaunchPanel } from "@/components/admin/LaunchPanel";
import { CARD } from "@/components/admin/ui";
import type { Attention, Tab } from "@/components/admin/admin-shell-model";

type Item = { tab: Tab; label: string; hint: string; count: number | undefined };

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
  const items: Item[] = (
    [
      {
        tab: "leads",
        label: "Новые заявки",
        hint: "Клиент ждёт ответа",
        count: counts.leads,
      },
      {
        tab: "chats",
        label: "Чаты с пометкой",
        hint: "Жалоба или подозрительное сообщение",
        count: counts.chats,
      },
      {
        tab: "placement",
        label: "Размещение",
        hint: "Анкеты на модерации и жалобы",
        count: counts.placement,
      },
      {
        tab: "trust",
        label: "Проверки доверия",
        hint: "Заявки на проверку и жалобы",
        count: counts.trust,
      },
      {
        tab: "reviews",
        label: "Отзывы",
        hint: "Ждут проверки перед публикацией",
        count: counts.reviews,
      },
    ] satisfies Item[]
  ).filter((i) => allowed.has(i.tab));
  const waiting = items.filter((i) => (i.count ?? 0) > 0);
  const loading = items.some((i) => i.count === undefined);

  const actions: { tab: Tab; label: string; icon: typeof Plus; onClick?: () => void }[] = [
    { tab: "profiles", label: "Новая анкета", icon: Plus, onClick: onNewProfile },
    { tab: "leads", label: "Все заявки", icon: Inbox },
    { tab: "clients", label: "Найти клиента", icon: Contact },
    { tab: "settings", label: "Контакты и цены", icon: Settings2 },
    { tab: "texts", label: "Изменить текст на сайте", icon: Type },
  ];

  return (
    <div className="space-y-6">
      <section aria-labelledby="ov-waiting">
        <h3 id="ov-waiting" className="text-[0.8125rem] font-medium text-ink-2 mb-2.5">
          Ждут вашего ответа
        </h3>
        {items.length === 0 ? null : waiting.length === 0 && !loading ? (
          <div className={`${CARD} flex items-center gap-3 px-4 py-4`}>
            <CheckCircle2 className="w-5 h-5 text-emerald-400 shrink-0" aria-hidden="true" />
            <p className="text-[0.9375rem] text-ink">Всё разобрано: новых заявок и проверок нет.</p>
          </div>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            {(waiting.length ? waiting : items).map((i) => (
              <button
                key={i.tab}
                type="button"
                onClick={() => onGo(i.tab)}
                className={`${CARD} group flex items-center gap-3.5 px-4 py-3.5 text-start transition-colors hover:border-gold-line ${
                  (i.count ?? 0) > 0 ? "border-gold-line bg-brand-tint" : ""
                }`}
              >
                <span
                  className={`font-serif text-[2rem] leading-none tabular-nums min-w-[2ch] ${
                    (i.count ?? 0) > 0 ? "text-brand-2" : "text-ink-muted"
                  }`}
                >
                  {i.count ?? "—"}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block text-[0.9375rem] font-medium text-ink">{i.label}</span>
                  <span className="block text-[0.75rem] text-ink-muted">{i.hint}</span>
                </span>
                <ArrowRight
                  className="w-4 h-4 text-ink-muted group-hover:text-brand shrink-0"
                  aria-hidden="true"
                />
              </button>
            ))}
          </div>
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
    </div>
  );
}
