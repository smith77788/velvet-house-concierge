import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { AlertTriangle, Check, Power, RefreshCw, ShieldOff } from "lucide-react";
import { toast } from "@/lib/toast";
import {
  adminFeatureFlags,
  adminRegisterFeatureFlag,
  adminSetFeatureFlagState,
} from "@/lib/feature-flags.server";
import { getInitData, haptic } from "@/lib/telegram";
import { errorText } from "@/lib/error-text";
import { Badge, CARD, Empty, Field, INPUT, Section } from "./ui";

function dateText(value: string): string {
  return new Intl.DateTimeFormat("ru-RU", {
    dateStyle: "medium",
    timeStyle: "short",
  }).format(new Date(value));
}

export function FeatureFlagsPanel() {
  const qc = useQueryClient();
  const [reason, setReason] = useState("");
  const [draft, setDraft] = useState({
    key: "",
    description: "",
    owner: "product",
    metricName: "",
    expiresAt: "",
    audience: "all" as "all" | "percentage",
    percent: "25",
  });
  const flags = useQuery({
    queryKey: ["admin-feature-flags"],
    queryFn: () => adminFeatureFlags({ data: { initData: getInitData() } }),
    staleTime: 10_000,
  });
  const update = useMutation({
    mutationFn: (input: { key: string; reason: string; enabled?: boolean; killSwitch?: boolean }) =>
      adminSetFeatureFlagState({ data: { initData: getInitData(), ...input } }),
    onSuccess: () => {
      haptic.success();
      setReason("");
      toast.success("Состояние функции сохранено");
      void qc.invalidateQueries({ queryKey: ["admin-feature-flags"] });
    },
    onError: (error: unknown) => toast.error(errorText(error)),
  });
  const register = useMutation({
    mutationFn: () => {
      const expiry = draft.expiresAt ? new Date(draft.expiresAt).toISOString() : "";
      return adminRegisterFeatureFlag({
        data: {
          initData: getInitData(),
          key: draft.key,
          description: draft.description,
          owner: draft.owner,
          metricName: draft.metricName,
          expiresAt: expiry,
          audience:
            draft.audience === "all"
              ? { kind: "all" as const }
              : { kind: "percentage" as const, percent: Number(draft.percent) },
          reason,
        },
      });
    },
    onSuccess: () => {
      haptic.success();
      setReason("");
      setDraft({
        key: "",
        description: "",
        owner: "product",
        metricName: "",
        expiresAt: "",
        audience: "all",
        percent: "25",
      });
      toast.success("Функция зарегистрирована в выключенном состоянии");
      void qc.invalidateQueries({ queryKey: ["admin-feature-flags"] });
    },
    onError: (error: unknown) => toast.error(errorText(error)),
  });

  const change = (input: { key: string; enabled?: boolean; killSwitch?: boolean }) => {
    const value = reason.trim();
    if (value.length < 3) {
      toast.error("Укажите причину изменения (минимум 3 символа)");
      return;
    }
    haptic.tap();
    update.mutate({ ...input, reason: value });
  };

  const registerFlag = () => {
    if (reason.trim().length < 3) {
      toast.error("Укажите причину регистрации (минимум 3 символа)");
      return;
    }
    if (!draft.expiresAt || Number.isNaN(new Date(draft.expiresAt).getTime())) {
      toast.error("Укажите дату окончания rollout");
      return;
    }
    haptic.tap();
    register.mutate();
  };

  if (flags.isLoading) {
    return <p className="text-sm text-ink-muted">Загружаем переключатели…</p>;
  }
  if (flags.isError) {
    return (
      <div className={`${CARD} p-5`} role="alert">
        <p className="text-sm text-ink-2">Не удалось загрузить управление функциями.</p>
        <button
          type="button"
          onClick={() => void flags.refetch()}
          className="mt-3 inline-flex items-center gap-2 rounded-xl border border-line-strong px-3 py-2 text-sm text-ink hover:bg-paper-2"
        >
          <RefreshCw className="h-4 w-4" aria-hidden="true" /> Повторить
        </button>
      </div>
    );
  }

  const data = flags.data;
  return (
    <div className="space-y-4">
      <Section
        title="Безопасный rollout"
        hint="Только владелец может включать функции. Kill switch мгновенно выключает функцию, а каждое действие сохраняется в журнале."
      >
        <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_minmax(12rem,18rem)] sm:items-end">
          <Field
            label="Причина изменения"
            hint="Она попадёт в журнал аудита и помогает безопасно откатить rollout."
          >
            <input
              value={reason}
              onChange={(event) => setReason(event.target.value)}
              className={INPUT}
              maxLength={300}
              placeholder="Например: включаем после smoke-теста"
            />
          </Field>
          <div className="rounded-xl border border-line bg-paper-2 px-3 py-2 text-xs text-ink-muted">
            <span className="font-medium text-ink-2">Fail-closed:</span> истёкшая, выключенная или
            остановленная функция не выдаётся пользователю.
          </div>
        </div>
      </Section>

      <Section
        title="Функции"
        hint="Определения приходят из базы данных, а не из локального состояния браузера. Новые функции всегда регистрируются выключенными."
      >
        <div className="mb-4 rounded-2xl border border-gold-line bg-brand-tint p-4">
          <h3 className="font-medium text-ink">Зарегистрировать rollout</h3>
          <p className="mt-1 text-xs leading-relaxed text-ink-muted">
            Это только регистрация контракта. После smoke-теста владелец отдельно включает функцию.
            Доступ, платежи, согласие и публикация не могут обходиться этим переключателем.
          </p>
          <div className="mt-3 grid gap-3 sm:grid-cols-2">
            <Field label="Ключ">
              <input
                value={draft.key}
                onChange={(event) => setDraft((value) => ({ ...value, key: event.target.value }))}
                className={INPUT}
                placeholder="availability.smart-graph"
                autoComplete="off"
              />
            </Field>
            <Field label="Владелец">
              <input
                value={draft.owner}
                onChange={(event) => setDraft((value) => ({ ...value, owner: event.target.value }))}
                className={INPUT}
                placeholder="product"
              />
            </Field>
            <Field label="Описание">
              <input
                value={draft.description}
                onChange={(event) =>
                  setDraft((value) => ({ ...value, description: event.target.value }))
                }
                className={INPUT}
                placeholder="Зачем нужен rollout"
              />
            </Field>
            <Field label="Метрика">
              <input
                value={draft.metricName}
                onChange={(event) =>
                  setDraft((value) => ({ ...value, metricName: event.target.value }))
                }
                className={INPUT}
                placeholder="smart_graph_exposure"
              />
            </Field>
            <Field label="Истекает">
              <input
                type="datetime-local"
                value={draft.expiresAt}
                onChange={(event) =>
                  setDraft((value) => ({ ...value, expiresAt: event.target.value }))
                }
                className={INPUT}
              />
            </Field>
            <Field label="Аудитория">
              <select
                value={draft.audience}
                onChange={(event) =>
                  setDraft((value) => ({
                    ...value,
                    audience: event.target.value as "all" | "percentage",
                  }))
                }
                className={INPUT}
              >
                <option value="all">Все пользователи (после включения)</option>
                <option value="percentage">Процент пользователей</option>
              </select>
            </Field>
            {draft.audience === "percentage" && (
              <Field label="Процент">
                <input
                  type="number"
                  min="0"
                  max="100"
                  step="1"
                  value={draft.percent}
                  onChange={(event) =>
                    setDraft((value) => ({ ...value, percent: event.target.value }))
                  }
                  className={INPUT}
                />
              </Field>
            )}
          </div>
          <button
            type="button"
            disabled={register.isPending}
            onClick={registerFlag}
            className="mt-3 inline-flex min-h-11 items-center rounded-xl bg-brand px-4 text-sm font-medium text-paper disabled:opacity-50"
          >
            {register.isPending ? "Регистрируем…" : "Зарегистрировать выключенной"}
          </button>
        </div>
        {!data?.flags.length ? (
          <Empty>
            Пока нет зарегистрированных функций. Добавляйте их через код и только после тестов.
          </Empty>
        ) : (
          <div className="space-y-3">
            {data.flags.map((flag) => (
              <article key={flag.key} className="rounded-2xl border border-line bg-paper-2 p-4">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <h3 className="font-mono text-sm text-ink break-all">{flag.key}</h3>
                      <Badge tone={flag.killSwitch ? "warn" : flag.enabled ? "ok" : "muted"}>
                        {flag.killSwitch ? "Остановлена" : flag.enabled ? "Включена" : "Выключена"}
                      </Badge>
                    </div>
                    <p className="mt-1 text-sm text-ink-2">{flag.description}</p>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      disabled={update.isPending}
                      onClick={() => change({ key: flag.key, enabled: !flag.enabled })}
                      className="inline-flex items-center gap-1.5 rounded-xl border border-line-strong px-3 py-2 text-xs font-medium text-ink hover:bg-card disabled:opacity-50"
                    >
                      <Power className="h-3.5 w-3.5" aria-hidden="true" />
                      {flag.enabled ? "Выключить" : "Включить"}
                    </button>
                    <button
                      type="button"
                      disabled={update.isPending}
                      onClick={() => {
                        if (
                          !flag.killSwitch &&
                          !window.confirm("Остановить эту функцию для всех пользователей?")
                        )
                          return;
                        change({ key: flag.key, killSwitch: !flag.killSwitch });
                      }}
                      className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-2 text-xs font-medium disabled:opacity-50 ${
                        flag.killSwitch
                          ? "border-emerald-400/30 text-emerald-300 hover:bg-emerald-400/10"
                          : "border-amber-400/30 text-amber-300 hover:bg-amber-400/10"
                      }`}
                    >
                      <ShieldOff className="h-3.5 w-3.5" aria-hidden="true" />
                      {flag.killSwitch ? "Снять остановку" : "Kill switch"}
                    </button>
                  </div>
                </div>
                <dl className="mt-4 grid gap-2 text-xs text-ink-muted sm:grid-cols-3">
                  <div>
                    <dt>Владелец</dt>
                    <dd className="mt-0.5 text-ink-2">{flag.owner}</dd>
                  </div>
                  <div>
                    <dt>Аудитория</dt>
                    <dd className="mt-0.5 text-ink-2">{audienceText(flag.audience)}</dd>
                  </div>
                  <div>
                    <dt>Истекает</dt>
                    <dd className="mt-0.5 text-ink-2">{dateText(flag.expiresAt)}</dd>
                  </div>
                </dl>
                <p className="mt-3 text-[0.6875rem] text-ink-muted">
                  Метрика: {flag.metricName} · обновлено {dateText(flag.updatedAt)}
                </p>
              </article>
            ))}
          </div>
        )}
      </Section>

      <Section
        title="Журнал изменений"
        hint="Последние действия владельца по rollout и аварийной остановке."
      >
        {!data?.audit.length ? (
          <Empty>Изменений пока нет.</Empty>
        ) : (
          <ul className="divide-y divide-line">
            {data.audit.map((event, index) => (
              <li
                key={`${event.key}-${event.at}-${index}`}
                className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2.5 text-xs"
              >
                <Check className="h-4 w-4 text-emerald-400" aria-hidden="true" />
                <span className="font-mono text-ink-2">{event.key}</span>
                <Badge tone={event.action === "kill" ? "warn" : "muted"}>{event.action}</Badge>
                <span className="text-ink-muted">{event.reason}</span>
                <time className="ms-auto text-ink-muted" dateTime={event.at}>
                  {dateText(event.at)}
                </time>
              </li>
            ))}
          </ul>
        )}
      </Section>

      <p className="flex items-start gap-2 text-xs leading-relaxed text-amber-300/80">
        <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
        Переключатель не подменяет проверки доступа, платежей или согласия. Критические операции
        всегда должны оставаться fail-closed.
      </p>
    </div>
  );
}

function audienceText(audience: { kind: string; percent?: number }): string {
  if (audience.kind === "all") return "все пользователи";
  if (audience.kind === "percentage") return `${audience.percent ?? 0}% пользователей`;
  if (audience.kind === "users") return "выбранные пользователи";
  if (audience.kind === "roles") return "выбранные роли";
  return "ограниченная аудитория";
}
