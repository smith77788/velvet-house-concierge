import { useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "@/lib/toast";
import { RefreshCw } from "lucide-react";
import { adminDeal, adminDealBoard, adminUpdateDeal } from "@/lib/deals.server";
import { CURRENCIES, STAGES, STAGE_LABEL, type Currency, type Stage } from "@/lib/deal-stages";
import { getInitData, haptic } from "@/lib/telegram";
import type { BoardCard } from "@/server/deals";
import { CARD, Empty, INPUT } from "./ui";

// Deal funnel: a board of clients by stage (admin tab «Воронка») and the
// stage/amount box on the client card.

function days(iso: string): string {
  const d = Math.floor((Date.now() - Date.parse(iso)) / 86_400_000);
  return d < 1 ? "сегодня" : `${d} дн.`;
}

function money(amount: number, currency: string): string {
  return `${amount.toLocaleString("ru-RU", { maximumFractionDigits: 2 })} ${currency}`;
}

function sums(cards: BoardCard[]): string {
  const by = new Map<string, number>();
  for (const c of cards) if (c.amount) by.set(c.currency, (by.get(c.currency) ?? 0) + c.amount);
  return [...by].map(([cur, v]) => money(v, cur)).join(" · ");
}

const TONE: Record<Stage, string> = {
  interest: "border-line-strong",
  contact: "border-sky-400/40",
  offer: "border-violet-400/40",
  talks: "border-amber-400/50",
  won: "border-emerald-400/50",
  lost: "border-rose-400/40",
};

function useSetStage() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (v: { id: string; stage?: Stage; amount?: number | null; currency?: Currency }) =>
      adminUpdateDeal({ data: { initData: getInitData(), ...v } }),
    onSuccess: (_r, v) => {
      haptic.success();
      void qc.invalidateQueries({ queryKey: ["deal-board"] });
      void qc.invalidateQueries({ queryKey: ["deal", v.id] });
      void qc.invalidateQueries({ queryKey: ["crm-card", v.id] });
    },
    onError: (e) => toast.error((e as Error).message || "Не удалось сохранить"),
  });
}

export function DealsPanel({ onOpenClient }: { onOpenClient?: (id: string) => void }) {
  const q = useQuery({
    queryKey: ["deal-board"],
    queryFn: () => adminDealBoard({ data: { initData: getInitData() } }),
    staleTime: 15_000,
    refetchInterval: 60_000,
  });
  const set = useSetStage();
  const [manager, setManager] = useState<string>("all");
  const cards = useMemo(
    () =>
      (q.data?.cards ?? []).filter(
        (c) => manager === "all" || String(c.managerId ?? "none") === manager,
      ),
    [q.data?.cards, manager],
  );
  if (q.isLoading) return <p className="text-sm text-ink-muted">Загружаем воронку…</p>;
  if (q.isError)
    return (
      <div className={`${CARD} p-5`} role="alert">
        <p className="text-sm text-ink-2">Воронка временно недоступна.</p>
        <button type="button" onClick={() => void q.refetch()} className="btn-secondary mt-3">
          <RefreshCw className="h-4 w-4" aria-hidden="true" /> Повторить
        </button>
      </div>
    );
  const managers = q.data?.managers ?? {};
  if (!q.data?.cards.length)
    return (
      <Empty>
        Воронка заполнится сама: бот раскладывает клиентов по этапам по их действиям (открыл
        приложение, вы написали, отправили подбор, пришла заявка). Первый проход занимает до 5
        минут.
      </Empty>
    );
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <select
          className={`${INPUT} max-w-60`}
          value={manager}
          onChange={(e) => setManager(e.target.value)}
          aria-label="Менеджер"
        >
          <option value="all">Все менеджеры</option>
          <option value="none">Без менеджера</option>
          {Object.entries(managers).map(([id, name]) => (
            <option key={id} value={id}>
              {name}
            </option>
          ))}
        </select>
        <p className="text-[0.75rem] text-ink-muted">
          Этап можно сменить прямо на карточке. Закрытые сделки видны 30 дней.
        </p>
      </div>
      <div className="flex gap-3 overflow-x-auto pb-3 snap-x">
        {STAGES.map((stage) => {
          const col = cards.filter((c) => c.stage === stage);
          const total = sums(col);
          return (
            <section
              key={stage}
              className="w-64 shrink-0 snap-start rounded-2xl border border-line bg-paper-2/50 p-2"
            >
              <header className="px-1.5 pt-1 pb-2">
                <h3 className="text-[0.875rem] font-medium text-ink">
                  {STAGE_LABEL[stage]} <span className="text-ink-muted">· {col.length}</span>
                </h3>
                {total && <p className="text-[0.75rem] text-ink-muted">{total}</p>}
              </header>
              <ul className="space-y-2">
                {col.map((c) => (
                  <li
                    key={c.clientId}
                    className={`rounded-xl border-l-2 ${TONE[stage]} bg-card p-2.5 text-[0.8125rem]`}
                  >
                    <button
                      type="button"
                      className="block w-full text-left text-ink font-medium truncate"
                      onClick={() => onOpenClient?.(c.clientId)}
                      disabled={!onOpenClient}
                    >
                      {c.name || "Гость"}
                      {c.username && (
                        <span className="text-ink-muted font-normal"> @{c.username}</span>
                      )}
                    </button>
                    <p className="mt-0.5 text-[0.75rem] text-ink-muted">
                      {c.amount ? `${money(c.amount, c.currency)} · ` : ""}на этапе{" "}
                      {days(c.stageAt)}
                      {c.managerId && managers[c.managerId] ? ` · ${managers[c.managerId]}` : ""}
                    </p>
                    <select
                      className="mt-1.5 w-full rounded-lg bg-paper-2 border border-line px-2 py-1 text-[0.75rem] text-ink-2"
                      value={c.stage}
                      aria-label="Этап"
                      onChange={(e) =>
                        set.mutate({ id: c.clientId, stage: e.target.value as Stage })
                      }
                    >
                      {STAGES.map((s) => (
                        <option key={s} value={s}>
                          {STAGE_LABEL[s]}
                        </option>
                      ))}
                    </select>
                  </li>
                ))}
              </ul>
            </section>
          );
        })}
      </div>
    </div>
  );
}

/** Stage, amount and stage history on the client card. */
export function DealBox({ clientId }: { clientId: string }) {
  const q = useQuery({
    queryKey: ["deal", clientId],
    queryFn: () => adminDeal({ data: { initData: getInitData(), id: clientId } }),
  });
  const set = useSetStage();
  const deal = q.data?.deal;
  const [amount, setAmount] = useState<string | null>(null);
  const [showHistory, setShowHistory] = useState(false);
  const shownAmount = amount ?? (deal?.amount != null ? String(deal.amount) : "");
  const saveAmount = () => {
    if (amount === null) return;
    const n = amount.trim() === "" ? null : Number(amount.replace(",", ".").replace(/\s/g, ""));
    if (n !== null && (!Number.isFinite(n) || n < 0)) return void toast.error("Сумма — число");
    set.mutate({ id: clientId, amount: n }, { onSuccess: () => setAmount(null) });
  };
  return (
    <div>
      <div className="text-[0.75rem] font-medium text-ivory/50 mb-1.5">Сделка</div>
      <div className="flex flex-wrap gap-1.5">
        {STAGES.map((s) => (
          <button
            key={s}
            type="button"
            onClick={() => set.mutate({ id: clientId, stage: s })}
            aria-pressed={deal?.stage === s}
            className={`rounded-full border px-2.5 py-1 text-[0.75rem] ${
              deal?.stage === s
                ? "border-gold bg-gold/12 text-gold"
                : "border-line-strong text-ivory/60"
            }`}
          >
            {STAGE_LABEL[s]}
          </button>
        ))}
      </div>
      <div className="mt-2 flex gap-2">
        <input
          className={`${INPUT} max-w-40`}
          inputMode="decimal"
          placeholder="Сумма"
          value={shownAmount}
          onChange={(e) => setAmount(e.target.value)}
          onBlur={saveAmount}
          onKeyDown={(e) => e.key === "Enter" && saveAmount()}
          aria-label="Сумма сделки"
        />
        <select
          className={`${INPUT} max-w-28`}
          value={deal?.currency ?? "USD"}
          onChange={(e) => set.mutate({ id: clientId, currency: e.target.value as Currency })}
          aria-label="Валюта"
        >
          {CURRENCIES.map((c) => (
            <option key={c}>{c}</option>
          ))}
        </select>
      </div>
      {!!q.data?.history.length && (
        <div className="mt-2">
          <button
            type="button"
            className="text-[0.75rem] text-ivory/50 underline"
            onClick={() => setShowHistory((v) => !v)}
          >
            {showHistory ? "Скрыть историю этапов" : "История этапов"}
          </button>
          {showHistory && (
            <ul className="mt-1.5 space-y-1 text-[0.75rem] text-ivory/60">
              {q.data.history.map((h, i) => (
                <li key={i}>
                  {new Date(h.at).toLocaleString("ru-RU", {
                    day: "numeric",
                    month: "short",
                    hour: "2-digit",
                    minute: "2-digit",
                  })}{" "}
                  · {h.from ? `${STAGE_LABEL[h.from]} → ` : ""}
                  {STAGE_LABEL[h.to]} · {h.actor === "авто" ? "автоматически" : h.actor}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}
