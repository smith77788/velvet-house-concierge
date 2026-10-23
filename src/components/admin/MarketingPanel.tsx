import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Copy, Power, RefreshCw } from "lucide-react";
import { toast } from "@/lib/toast";
import {
  mktAddCost,
  mktBatches,
  mktCampaignStatus,
  mktCandidates,
  mktCreateCampaign,
  mktDecideBatch,
  mktDecideCandidate,
  mktFunnel,
  mktOverview,
  mktRecordConsent,
  mktRunNow,
  mktSetEnabled,
  mktSetPolicy,
  mktSetRevenue,
  mktSetSourceStatus,
  mktUploadBatch,
} from "@/lib/marketing.server";
import type { StaffPerm } from "@/lib/staff-perms";
import { getInitData, haptic } from "@/lib/telegram";
import { errorText } from "@/lib/error-text";
import { Badge, CARD, Empty, Field, INPUT, Section } from "./ui";

// Marketing module: where guests come from, what each campaign costs and
// earns, consent and the stop list. Reports show no client contacts.

type Money = Record<string, number>;

const nf = new Intl.NumberFormat("ru-RU", { maximumFractionDigits: 2 });
const minorToText = (cur: string, v: number) =>
  `${nf.format(cur === "XTR" ? v : v / 100)} ${cur === "XTR" ? "⭐" : cur}`;
const money = (m: Money) => {
  const parts = Object.entries(m).filter(([, v]) => v !== 0);
  return parts.length ? parts.map(([c, v]) => minorToText(c, v)).join(" · ") : "—";
};
const count = (n: number | null) => (n === null ? "<5" : nf.format(n));
const toMinor = (raw: string, cur: string) => {
  const v = Number(raw.replace(/\s/g, "").replace(",", "."));
  if (!Number.isFinite(v) || v < 0) return null;
  return Math.round(cur.toUpperCase() === "XTR" ? v : v * 100);
};

const SOURCE_STATUS: Record<string, string> = {
  approved: "одобрен",
  quarantined: "карантин",
  forbidden: "запрещён",
};

export function MarketingPanel({ owner, perms }: { owner: boolean; perms: Set<StaffPerm> }) {
  const qc = useQueryClient();
  const can = (p: StaffPerm) => owner || perms.has(p);
  const overview = useQuery({
    queryKey: ["mkt-overview"],
    queryFn: () => mktOverview({ data: { initData: getInitData() } }),
    staleTime: 30_000,
  });
  const refresh = () => void qc.invalidateQueries({ queryKey: ["mkt-overview"] });
  const act = useMutation({
    mutationFn: (fn: () => Promise<unknown>) => fn(),
    onSuccess: () => {
      haptic.success();
      toast.success("Сохранено");
      refresh();
      void qc.invalidateQueries({ queryKey: ["mkt-candidates"] });
      void qc.invalidateQueries({ queryKey: ["mkt-batches"] });
    },
    onError: (e: unknown) => toast.error(errorText(e)),
  });
  const run = (fn: () => Promise<unknown>) => act.mutate(fn);

  if (overview.isLoading) return <p className="text-sm text-ink-muted">Загружаем маркетинг…</p>;
  if (overview.isError || !overview.data) {
    return (
      <div className={`${CARD} p-5`} role="alert">
        <p className="text-sm text-ink-2">Раздел временно недоступен.</p>
        <button
          type="button"
          onClick={() => void overview.refetch()}
          className="btn-secondary mt-3"
        >
          <RefreshCw className="h-4 w-4" aria-hidden="true" /> Повторить
        </button>
      </div>
    );
  }
  const d = overview.data;
  const init = getInitData;

  return (
    <div className="space-y-4">
      <Section
        title="Маркетинговый модуль"
        hint="Источники каждого клиента, кампании, CAC и маржа. Рассылки только тем, кто дал согласие и не в стоп-листе."
        actions={
          owner ? (
            <>
              <button
                type="button"
                className={d.enabled ? "btn-secondary" : "btn-primary"}
                disabled={act.isPending}
                onClick={() =>
                  run(() => mktSetEnabled({ data: { initData: init(), on: !d.enabled } }))
                }
              >
                <Power className="h-4 w-4" aria-hidden="true" />{" "}
                {d.enabled ? "Выключить" : "Включить"}
              </button>
              {d.enabled && (
                <button
                  type="button"
                  className="btn-secondary"
                  disabled={act.isPending}
                  onClick={() => run(() => mktRunNow({ data: { initData: init() } }))}
                >
                  <RefreshCw className="h-4 w-4" aria-hidden="true" /> Пересчитать
                </button>
              )}
            </>
          ) : undefined
        }
      >
        <div className="flex flex-wrap gap-2 text-[0.8125rem]">
          <Badge tone={d.enabled ? "ok" : "muted"}>{d.enabled ? "Включён" : "Выключен"}</Badge>
          <Badge tone={d.keysReady ? "ok" : "warn"}>
            {d.keysReady ? "Шифрование настроено" : "Нет ключей шифрования"}
          </Badge>
          <Badge>Согласий: {d.counts.consentGranted}</Badge>
          <Badge>Нужно переподтвердить: {d.counts.reconfirmNeeded}</Badge>
          <Badge>В стоп-листе: {d.counts.suppressed}</Badge>
          <Badge tone={d.counts.openCandidates ? "warn" : "muted"}>
            Возможных дублей: {d.counts.openCandidates}
          </Badge>
          <Badge tone={d.counts.quarantinedBatches ? "warn" : "muted"}>
            Партий в карантине: {d.counts.quarantinedBatches}
          </Badge>
        </div>
        {!d.keysReady && owner && (
          <p className="mt-3 text-[0.8125rem] text-ink-muted">
            Чтобы включить модуль, добавьте в Railway переменные MKT_PII_KEYS (например «1:длинный
            случайный ключ») и MKT_PII_PEPPER, каждая не короче 32 символов, и сохраните копию
            ключей отдельно: без них зашифрованные контакты не прочитать.
          </p>
        )}
      </Section>

      <Funnel />

      <Section
        title="CAC и маржа"
        hint="По первому касанию. CAC: расходы на новых платящих клиентов. Маржа: выручка агентства и оплаты доступа минус расходы, по каждой валюте отдельно."
      >
        {!d.report.length ? (
          <Empty>Данных пока нет. Включите модуль и заведите кампанию.</Empty>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-[0.8125rem]">
              <thead>
                <tr className="text-ink-muted">
                  <th className="text-start font-normal pb-2 pe-3">Кампания / источник</th>
                  <th className="text-end font-normal pb-2 pe-3">Людей</th>
                  <th className="text-end font-normal pb-2 pe-3">Новых платящих</th>
                  <th className="text-end font-normal pb-2 pe-3">Брони</th>
                  <th className="text-end font-normal pb-2 pe-3">Доступ</th>
                  <th className="text-end font-normal pb-2 pe-3">Расходы</th>
                  <th className="text-end font-normal pb-2 pe-3">CAC</th>
                  <th className="text-end font-normal pb-2">Маржа</th>
                </tr>
              </thead>
              <tbody>
                {d.report.map((r) => (
                  <tr key={r.key} className="border-t border-line">
                    <td className="py-2 pe-3 text-ink">
                      {r.campaign ?? r.source ?? "без источника"}
                      {r.sourceStatus && r.sourceStatus !== "approved" && (
                        <span className="ms-1 text-ink-muted">
                          ({SOURCE_STATUS[r.sourceStatus]})
                        </span>
                      )}
                    </td>
                    <td className="py-2 pe-3 text-end tabular-nums">{count(r.people)}</td>
                    <td className="py-2 pe-3 text-end tabular-nums">{count(r.newPaying)}</td>
                    <td className="py-2 pe-3 text-end tabular-nums">{r.bookings}</td>
                    <td className="py-2 pe-3 text-end tabular-nums">{r.accessPayments}</td>
                    <td className="py-2 pe-3 text-end tabular-nums">{money(r.spend)}</td>
                    <td className="py-2 pe-3 text-end tabular-nums">{money(r.cac)}</td>
                    <td className="py-2 text-end tabular-nums">
                      {money(r.margin)}
                      {r.missingRevenue > 0 && (
                        <span className="block text-[0.6875rem] text-ink-muted">
                          без выручки: {r.missingRevenue}
                        </span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Section>

      <Campaigns data={d} canManage={can("marketing_manage")} run={run} busy={act.isPending} />

      {owner && d.noRevenue.length > 0 && (
        <Revenue rows={d.noRevenue} run={run} busy={act.isPending} />
      )}

      <Section
        title="Источники"
        hint="Люди из источника в карантине видны в отчётах, но рекламные сообщения им не уйдут, пока источник не одобрен."
      >
        {!d.sources.length ? (
          <Empty>Источников пока нет.</Empty>
        ) : (
          <div className="space-y-2 text-[0.8125rem]">
            {d.sources.map((s) => (
              <div key={s.id} className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-ink">
                  {s.code}{" "}
                  <span className="text-ink-muted">
                    · {s.note || s.kind} · {count(s.people)} чел.
                  </span>
                </span>
                {owner ? (
                  <select
                    className={`${INPUT} !w-auto !min-h-9 !py-1`}
                    value={s.status}
                    aria-label={`Статус источника ${s.code}`}
                    onChange={(e) =>
                      run(() =>
                        mktSetSourceStatus({
                          data: {
                            initData: init(),
                            id: s.id,
                            status: e.target.value as "approved" | "quarantined" | "forbidden",
                          },
                        }),
                      )
                    }
                  >
                    {Object.entries(SOURCE_STATUS).map(([v, l]) => (
                      <option key={v} value={v}>
                        {l}
                      </option>
                    ))}
                  </select>
                ) : (
                  <Badge>{SOURCE_STATUS[s.status]}</Badge>
                )}
              </div>
            ))}
          </div>
        )}
      </Section>

      <Section
        title="Каналы"
        hint="Все каналы ниже открыты во всех странах. Можно выключить канал для отдельной страны."
      >
        <div className="space-y-2 text-[0.8125rem]">
          {d.countries.map((country) => (
            <div key={country}>
              <p className="mb-1 font-medium text-ink-2">{country}</p>
              <div className="flex flex-wrap gap-2">
                {d.channels.map((c) => {
                  const off = d.policies.some(
                    (p) => p.country === country && p.channel === c.id && p.status === "blocked",
                  );
                  return (
                    <button
                      key={c.id}
                      type="button"
                      disabled={!owner || act.isPending}
                      aria-pressed={!off}
                      onClick={() =>
                        run(() =>
                          mktSetPolicy({
                            data: {
                              initData: init(),
                              channel: c.id,
                              country,
                              status: off ? "allowed" : "blocked",
                            },
                          }),
                        )
                      }
                      className={`rounded-full border px-3 py-1 ${off ? "border-line text-ink-muted line-through" : "border-gold-line text-ink"}`}
                    >
                      {c.label}
                    </button>
                  );
                })}
              </div>
            </div>
          ))}
          <div className="pt-3">
            <p className="mb-1 font-medium text-ink-2">Учтите (правила площадок)</p>
            <ul className="space-y-1 text-ink-muted">
              {d.warnings.map((w) => (
                <li key={w}>{w}</li>
              ))}
            </ul>
          </div>
        </div>
      </Section>

      {can("marketing_consent") && <Consent run={run} busy={act.isPending} />}
      {owner && <Batches run={run} busy={act.isPending} />}
    </div>
  );
}

const FUNNEL_DAYS = [7, 30, 90] as const;

function Funnel() {
  const [days, setDays] = useState<(typeof FUNNEL_DAYS)[number]>(30);
  const q = useQuery({
    queryKey: ["mkt-funnel", days],
    queryFn: () => mktFunnel({ data: { initData: getInitData(), days } }),
    staleTime: 60_000,
  });
  const rows = q.data?.rows ?? [];
  const waiting = rows.reduce((n, r) => n + r.waiting, 0);
  const cell = (n: number | null) => (
    <td className="py-2 pe-3 text-end tabular-nums">{count(n)}</td>
  );
  return (
    <Section
      title="Где теряются заявки"
      hint="По источнику, откуда пришёл гость. Работает и при выключенном модуле. Сверху источники, где больше всего заявок ждут ответа или сорвались."
      actions={
        <div className="flex gap-1" role="group" aria-label="Период">
          {FUNNEL_DAYS.map((d) => (
            <button
              key={d}
              type="button"
              aria-pressed={days === d}
              onClick={() => setDays(d)}
              className={`rounded-full border px-3 py-1 text-[0.8125rem] ${days === d ? "border-gold-line text-ink" : "border-line text-ink-muted"}`}
            >
              {d} дн.
            </button>
          ))}
        </div>
      }
    >
      {q.isLoading ? (
        <p className="text-sm text-ink-muted">Считаем…</p>
      ) : q.isError ? (
        <p className="text-sm text-ink-2" role="alert">
          Не удалось посчитать.{" "}
          <button type="button" className="underline" onClick={() => void q.refetch()}>
            Повторить
          </button>
        </p>
      ) : !rows.length ? (
        <Empty>За этот период заявок и новых людей нет.</Empty>
      ) : (
        <>
          {waiting > 0 && (
            <p className="mb-3 text-[0.8125rem] text-[var(--destructive)]" role="status">
              {waiting} {waiting === 1 ? "заявка ждёт" : "заявок ждут"} ответа дольше{" "}
              {q.data!.waitingMinutes} мин. Это самые дорогие потери: человек уже написал.
            </p>
          )}
          <div className="overflow-x-auto">
            <table className="w-full text-[0.8125rem]">
              <thead>
                <tr className="text-ink-muted">
                  <th className="text-start font-normal pb-2 pe-3">Источник</th>
                  <th className="text-end font-normal pb-2 pe-3">Новых людей</th>
                  <th className="text-end font-normal pb-2 pe-3">Заявок</th>
                  <th className="text-end font-normal pb-2 pe-3">Ответили</th>
                  <th className="text-end font-normal pb-2 pe-3">Ждут ответа</th>
                  <th className="text-end font-normal pb-2 pe-3">Оплачено</th>
                  <th className="text-end font-normal pb-2 pe-3">Сорвалось</th>
                  <th className="text-end font-normal pb-2 pe-3">Состоялось</th>
                  <th className="text-end font-normal pb-2">Первый ответ</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.source} className="border-t border-line">
                    <td className="py-2 pe-3 text-ink">
                      {r.note || r.source}
                      {r.note && <span className="block text-ink-muted">{r.source}</span>}
                    </td>
                    {cell(r.people)}
                    {cell(r.requests)}
                    {cell(r.answered)}
                    <td
                      className={`py-2 pe-3 text-end tabular-nums ${r.waiting ? "text-[var(--destructive)] font-medium" : ""}`}
                    >
                      {r.waiting}
                    </td>
                    {cell(r.paid)}
                    {cell(r.lost)}
                    <td className="py-2 pe-3 text-end tabular-nums">
                      {count(r.done)}
                      {r.doneRate != null && (
                        <span className="block text-ink-muted">{r.doneRate}%</span>
                      )}
                    </td>
                    <td className="py-2 text-end tabular-nums">
                      {r.medianAnswerMinutes == null ? "—" : `${r.medianAnswerMinutes} мин`}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </Section>
  );
}

type Overview = Awaited<ReturnType<typeof mktOverview>>;
type Run = (fn: () => Promise<unknown>) => void;

function Campaigns({
  data,
  canManage,
  run,
  busy,
}: {
  data: Overview;
  canManage: boolean;
  run: Run;
  busy: boolean;
}) {
  const [draft, setDraft] = useState({
    code: "",
    name: "",
    channel: "tg_partner_channel",
    country: "RU",
    budget: "",
    currency: "RUB",
  });
  const [cost, setCost] = useState<
    Record<string, { amount: string; currency: string; on: string }>
  >({});
  const today = new Date().toISOString().slice(0, 10);
  const label = Object.fromEntries(data.channels.map((c) => [c.id, c.label]));
  return (
    <Section
      title="Кампании"
      hint="Код кампании становится ссылкой на бота. Если ссылка с таким кодом уже работала через /sources, её прошлые люди засчитаются кампании."
    >
      {!data.campaigns.length ? (
        <Empty>Кампаний пока нет.</Empty>
      ) : (
        <div className="space-y-3">
          {data.campaigns.map((c) => {
            const k = cost[c.id] ?? { amount: "", currency: c.currency ?? "RUB", on: today };
            return (
              <div key={c.id} className="rounded-xl border border-line p-3 text-[0.8125rem]">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-ink">
                    {c.name}{" "}
                    <span className="text-ink-muted">
                      · {label[c.channel] ?? c.channel} · {c.country}
                    </span>
                  </span>
                  {canManage ? (
                    <select
                      className={`${INPUT} !w-auto !min-h-9 !py-1`}
                      value={c.status}
                      aria-label={`Статус кампании ${c.name}`}
                      onChange={(e) =>
                        run(() =>
                          mktCampaignStatus({
                            data: {
                              initData: getInitData(),
                              id: c.id,
                              status: e.target.value as "draft" | "running" | "stopped",
                            },
                          }),
                        )
                      }
                    >
                      <option value="draft">черновик</option>
                      <option value="running">идёт</option>
                      <option value="stopped">остановлена</option>
                    </select>
                  ) : (
                    <Badge>{c.status}</Badge>
                  )}
                </div>
                <button
                  type="button"
                  className="mt-2 inline-flex items-center gap-1 break-all text-start text-brand-2"
                  onClick={() => {
                    void navigator.clipboard
                      ?.writeText(c.link)
                      .then(() => toast.success("Ссылка скопирована"));
                  }}
                >
                  <Copy className="h-3.5 w-3.5 shrink-0" aria-hidden="true" /> {c.link}
                </button>
                {canManage && (
                  <div className="mt-2 grid grid-cols-[1fr_5rem_8.5rem_auto] gap-2">
                    <input
                      className={INPUT}
                      inputMode="decimal"
                      placeholder="Потрачено"
                      aria-label="Сумма расхода"
                      value={k.amount}
                      onChange={(e) =>
                        setCost({ ...cost, [c.id]: { ...k, amount: e.target.value } })
                      }
                    />
                    <input
                      className={INPUT}
                      aria-label="Валюта"
                      value={k.currency}
                      maxLength={3}
                      onChange={(e) =>
                        setCost({
                          ...cost,
                          [c.id]: { ...k, currency: e.target.value.toUpperCase() },
                        })
                      }
                    />
                    <input
                      className={INPUT}
                      type="date"
                      aria-label="Дата расхода"
                      value={k.on}
                      onChange={(e) => setCost({ ...cost, [c.id]: { ...k, on: e.target.value } })}
                    />
                    <button
                      type="button"
                      className="btn-secondary"
                      disabled={busy || toMinor(k.amount, k.currency) === null || !k.amount}
                      onClick={() => {
                        const amountMinor = toMinor(k.amount, k.currency);
                        if (amountMinor === null) return;
                        run(() =>
                          mktAddCost({
                            data: {
                              initData: getInitData(),
                              campaignId: c.id,
                              spentOn: k.on,
                              amountMinor,
                              currency: k.currency,
                            },
                          }).then(() => setCost({ ...cost, [c.id]: { ...k, amount: "" } })),
                        );
                      }}
                    >
                      Добавить
                    </button>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
      {canManage && (
        <div className="mt-4 grid gap-3 sm:grid-cols-2">
          <Field label="Название">
            <input
              className={INPUT}
              value={draft.name}
              onChange={(e) => setDraft({ ...draft, name: e.target.value })}
            />
          </Field>
          <Field label="Код ссылки" hint="Латиница, цифры, _ и -">
            <input
              className={INPUT}
              value={draft.code}
              onChange={(e) => setDraft({ ...draft, code: e.target.value })}
            />
          </Field>
          <Field label="Канал">
            <select
              className={INPUT}
              value={draft.channel}
              onChange={(e) => setDraft({ ...draft, channel: e.target.value })}
            >
              {data.channels.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.label}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Страна" hint="Две буквы: RU, AE…">
            <input
              className={INPUT}
              maxLength={2}
              value={draft.country}
              onChange={(e) => setDraft({ ...draft, country: e.target.value.toUpperCase() })}
            />
          </Field>
          <Field label="Бюджет (необязательно)">
            <input
              className={INPUT}
              inputMode="decimal"
              value={draft.budget}
              onChange={(e) => setDraft({ ...draft, budget: e.target.value })}
            />
          </Field>
          <Field label="Валюта">
            <input
              className={INPUT}
              maxLength={3}
              value={draft.currency}
              onChange={(e) => setDraft({ ...draft, currency: e.target.value.toUpperCase() })}
            />
          </Field>
          <button
            type="button"
            className="btn-primary sm:col-span-2"
            disabled={busy || !draft.name.trim() || !draft.code.trim()}
            onClick={() =>
              run(() =>
                mktCreateCampaign({
                  data: {
                    initData: getInitData(),
                    code: draft.code,
                    name: draft.name,
                    channel: draft.channel,
                    country: draft.country,
                    budgetMinor: draft.budget ? toMinor(draft.budget, draft.currency) : null,
                    currency: draft.currency || null,
                  },
                }).then(() => setDraft({ ...draft, code: "", name: "", budget: "" })),
              )
            }
          >
            Создать кампанию
          </button>
        </div>
      )}
    </Section>
  );
}

function Revenue({ rows, run, busy }: { rows: Overview["noRevenue"]; run: Run; busy: boolean }) {
  const [input, setInput] = useState<Record<string, { amount: string; currency: string }>>({});
  return (
    <Section
      title="Выручка агентства по броням"
      hint="Сколько агентство заработало на состоявшейся встрече. Без этой цифры маржа по броням не считается."
    >
      <div className="space-y-2 text-[0.8125rem]">
        {rows.map((r) => {
          const v = input[r.leadId] ?? {
            amount: "",
            currency: r.currency && r.currency !== "XTR" ? r.currency : "RUB",
          };
          return (
            <div
              key={r.leadId}
              className="grid grid-cols-[1fr_7rem_4.5rem_auto] items-center gap-2"
            >
              <span className="text-ink">
                {new Date(r.completedAt).toLocaleDateString("ru-RU")} · {r.city || "—"}
                {r.campaign && <span className="text-ink-muted"> · {r.campaign}</span>}
                {r.gross != null && r.currency && (
                  <span className="block text-ink-muted">
                    чек клиента {minorToText(r.currency, r.gross)}
                  </span>
                )}
              </span>
              <input
                className={INPUT}
                inputMode="decimal"
                placeholder="Выручка"
                aria-label="Выручка агентства"
                value={v.amount}
                onChange={(e) =>
                  setInput({ ...input, [r.leadId]: { ...v, amount: e.target.value } })
                }
              />
              <input
                className={INPUT}
                maxLength={3}
                aria-label="Валюта"
                value={v.currency}
                onChange={(e) =>
                  setInput({
                    ...input,
                    [r.leadId]: { ...v, currency: e.target.value.toUpperCase() },
                  })
                }
              />
              <button
                type="button"
                className="btn-secondary"
                disabled={busy || !v.amount || toMinor(v.amount, v.currency) === null}
                onClick={() => {
                  const amountMinor = toMinor(v.amount, v.currency);
                  if (amountMinor === null) return;
                  run(() =>
                    mktSetRevenue({
                      data: {
                        initData: getInitData(),
                        leadId: r.leadId,
                        amountMinor,
                        currency: v.currency,
                      },
                    }),
                  );
                }}
              >
                OK
              </button>
            </div>
          );
        })}
      </div>
    </Section>
  );
}

function Consent({ run, busy }: { run: Run; busy: boolean }) {
  const candidates = useQuery({
    queryKey: ["mkt-candidates"],
    queryFn: () => mktCandidates({ data: { initData: getInitData() } }),
    staleTime: 30_000,
  });
  const [f, setF] = useState({
    clientId: "",
    channel: "tg_bot" as "tg_bot" | "email" | "sms",
    action: "granted" as "granted" | "withdrawn",
    evidence: "",
    suppress: true,
  });
  const reason = { phone: "тот же телефон", email: "тот же e-mail", username: "тот же @username" };
  return (
    <Section
      title="Согласие и дубли"
      hint="Согласие на рекламу записывается отдельно от заявки и только с доказательством: ссылкой на сообщение или формой."
    >
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="ID карточки клиента" hint="Из карточки в разделе «Клиенты»">
          <input
            className={INPUT}
            value={f.clientId}
            onChange={(e) => setF({ ...f, clientId: e.target.value.trim() })}
          />
        </Field>
        <Field label="Канал">
          <select
            className={INPUT}
            value={f.channel}
            onChange={(e) => setF({ ...f, channel: e.target.value as typeof f.channel })}
          >
            <option value="tg_bot">Сообщения бота</option>
            <option value="email">E-mail</option>
            <option value="sms">SMS</option>
          </select>
        </Field>
        <Field label="Действие">
          <select
            className={INPUT}
            value={f.action}
            onChange={(e) => setF({ ...f, action: e.target.value as typeof f.action })}
          >
            <option value="granted">Дал согласие</option>
            <option value="withdrawn">Отозвал согласие</option>
          </select>
        </Field>
        <Field label="Доказательство" hint="Например: сообщение в чате от 18.10, «да, присылайте»">
          <input
            className={INPUT}
            value={f.evidence}
            onChange={(e) => setF({ ...f, evidence: e.target.value })}
          />
        </Field>
        {f.action === "withdrawn" && (
          <label className="flex items-center gap-2 text-[0.8125rem] text-ink-2 sm:col-span-2">
            <input
              type="checkbox"
              checked={f.suppress}
              onChange={(e) => setF({ ...f, suppress: e.target.checked })}
            />
            Внести во всеобщий стоп-лист (никакой рекламы ни по одному каналу)
          </label>
        )}
        <button
          type="button"
          className="btn-primary sm:col-span-2"
          disabled={busy || !/^[0-9a-f-]{36}$/i.test(f.clientId)}
          onClick={() =>
            run(() =>
              mktRecordConsent({ data: { initData: getInitData(), ...f } }).then(() =>
                setF({ ...f, evidence: "" }),
              ),
            )
          }
        >
          Записать
        </button>
      </div>
      <h3 className="mt-6 mb-2 text-[0.875rem] font-medium text-ink-2">Возможные дубли</h3>
      {!candidates.data?.length ? (
        <Empty>Возможных дублей нет.</Empty>
      ) : (
        <div className="space-y-2 text-[0.8125rem]">
          {candidates.data.map((c) => (
            <div
              key={c.id}
              className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-line p-3"
            >
              <span className="text-ink">
                {c.a.name || c.a.id.slice(0, 8)} и {c.b.name || c.b.id.slice(0, 8)}
                <span className="text-ink-muted"> · {reason[c.reason]}</span>
              </span>
              <span className="flex gap-2">
                <button
                  type="button"
                  className="btn-secondary"
                  disabled={busy}
                  onClick={() =>
                    run(() =>
                      mktDecideCandidate({
                        data: { initData: getInitData(), id: c.id, status: "rejected" },
                      }),
                    )
                  }
                >
                  Разные люди
                </button>
                <button
                  type="button"
                  className="btn-secondary"
                  disabled={busy}
                  onClick={() =>
                    run(() =>
                      mktDecideCandidate({
                        data: { initData: getInitData(), id: c.id, status: "merged" },
                      }),
                    )
                  }
                >
                  Объединил в CRM
                </button>
              </span>
            </div>
          ))}
        </div>
      )}
    </Section>
  );
}

function Batches({ run, busy }: { run: Run; busy: boolean }) {
  const batches = useQuery({
    queryKey: ["mkt-batches"],
    queryFn: () => mktBatches({ data: { initData: getInitData() } }),
    staleTime: 30_000,
  });
  const [file, setFile] = useState<{ name: string; base64: string } | null>(null);
  const [source, setSource] = useState("");
  const [basis, setBasis] = useState("");
  const pick = async (f: File | undefined) => {
    if (!f) return setFile(null);
    if (f.size > 5 * 1024 * 1024) return toast.error("Файл больше 5 МБ");
    const buf = new Uint8Array(await f.arrayBuffer());
    let bin = "";
    for (let i = 0; i < buf.length; i += 0x8000)
      bin += String.fromCharCode(...buf.subarray(i, i + 0x8000));
    setFile({ name: f.name, base64: btoa(bin) });
  };
  const STATUS: Record<string, string> = {
    approved: "перенесена в CRM",
    rejected: "отклонена",
    expired: "истекла",
  };
  return (
    <Section
      title="Карантин импорта"
      hint="Список контактов из другой базы сначала ждёт здесь в зашифрованном виде. После «Одобрить» он попадает в «Клиенты», люди из стоп-листа пропускаются. Без решения партия удаляется через 30 дней."
    >
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Файл (CSV или XLSX)" hint="Колонки как в экспорте клиентов">
          <input
            className={INPUT}
            type="file"
            accept=".csv,.xlsx,.txt"
            onChange={(e) => void pick(e.target.files?.[0])}
          />
        </Field>
        <Field label="Источник" hint="Например old_crm. Латиница, цифры, _ и -">
          <input className={INPUT} value={source} onChange={(e) => setSource(e.target.value)} />
        </Field>
        <Field
          label="Откуда контакты и на каком основании"
          hint="Например: наши клиенты из старой CRM, оставляли заявки сами"
          className="sm:col-span-2"
        >
          <input className={INPUT} value={basis} onChange={(e) => setBasis(e.target.value)} />
        </Field>
        <button
          type="button"
          className="btn-primary sm:col-span-2"
          disabled={busy || !file || !source.trim() || basis.trim().length < 3}
          onClick={() =>
            run(() =>
              mktUploadBatch({
                data: {
                  initData: getInitData(),
                  fileName: file!.name,
                  base64: file!.base64,
                  source,
                  basis,
                },
              }).then((r) => {
                toast.success(
                  r.status === "rejected"
                    ? "Источник запрещён: строки не сохранены, люди внесены в стоп-лист"
                    : `В карантине: ${r.stored}, в стоп-листе: ${r.suppressed}`,
                );
                setFile(null);
                setBasis("");
              }),
            )
          }
        >
          Загрузить в карантин
        </button>
      </div>
      <div className="mt-4 space-y-2 text-[0.8125rem]">
        {(batches.data ?? []).map((b) => (
          <div
            key={b.id}
            className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-line p-3"
          >
            <span className="text-ink">
              {b.source ?? "—"} · {b.rows_total} строк · в карантине {b.stored} · в стоп-листе{" "}
              {b.rows_suppressed}
              <span className="block text-ink-muted">{b.declared_basis}</span>
            </span>
            {b.status === "quarantined" ? (
              <span className="flex gap-2">
                <button
                  type="button"
                  className="btn-secondary"
                  disabled={busy}
                  onClick={() =>
                    run(() =>
                      mktDecideBatch({
                        data: { initData: getInitData(), id: b.id, status: "rejected" },
                      }),
                    )
                  }
                >
                  Отклонить
                </button>
                <button
                  type="button"
                  className="btn-primary"
                  disabled={busy}
                  onClick={() =>
                    run(() =>
                      mktDecideBatch({
                        data: { initData: getInitData(), id: b.id, status: "approved" },
                      }),
                    )
                  }
                >
                  Одобрить
                </button>
              </span>
            ) : (
              <Badge>{STATUS[b.status] ?? b.status}</Badge>
            )}
          </div>
        ))}
      </div>
    </Section>
  );
}
