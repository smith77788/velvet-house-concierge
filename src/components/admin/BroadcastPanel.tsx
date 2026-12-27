import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { FlaskConical, RefreshCw, Send, Square } from "lucide-react";
import { toast } from "@/lib/toast";
import {
  broadcastCancel,
  broadcastCount,
  broadcastCreate,
  broadcastOverview,
  broadcastTest,
} from "@/lib/broadcast.server";
import { confirmAction, getInitData, haptic } from "@/lib/telegram";
import { errorText } from "@/lib/error-text";
import { getCity } from "@/lib/cities";
import { Badge, CARD, Empty, Field, INPUT, Section } from "./ui";

// «Рассылки»: one message to everyone who opened the bot (or a part of them).
// The owner writes it, sends a test to themselves, sees the exact number of
// recipients and starts it; the bot sends it slowly in the background and the
// list below shows delivery, blocks and the requests and payments it brought.

type Segment = "all" | "news" | "members" | "no_access" | "no_request" | "silent";
type Button = "none" | "catalog" | "premium";

const nf = new Intl.NumberFormat("ru-RU");
const pct = (a: number, b: number) => (b ? `${Math.round((a / b) * 100)}%` : "—");
const when = (iso: string | null) =>
  iso
    ? new Date(iso).toLocaleString("ru-RU", {
        day: "numeric",
        month: "short",
        hour: "2-digit",
        minute: "2-digit",
      })
    : "—";

const BUTTON_LABEL: Record<Button, string> = {
  none: "Без кнопки",
  catalog: "«Открыть каталог»",
  premium: "«Закрытый каталог»",
};

const STATUS: Record<string, { label: string; tone: "muted" | "brand" | "ok" | "warn" }> = {
  queued: { label: "в очереди", tone: "brand" },
  running: { label: "отправляется", tone: "brand" },
  done: { label: "завершена", tone: "ok" },
  cancelled: { label: "остановлена", tone: "warn" },
};

export function BroadcastPanel() {
  const qc = useQueryClient();
  const [text, setText] = useState("");
  const [button, setButton] = useState<Button>("catalog");
  const [segment, setSegment] = useState<Segment>("all");
  const [city, setCity] = useState("");

  const q = useQuery({
    queryKey: ["broadcast"],
    queryFn: () => broadcastOverview({ data: { initData: getInitData() } }),
    staleTime: 5_000,
    // While a broadcast is going, the numbers move: refresh every few seconds.
    refetchInterval: (query) =>
      query.state.data?.list.some((b) => b.status === "queued" || b.status === "running")
        ? 4_000
        : false,
  });
  const audience = { segment, city: city || undefined };
  const count = useQuery({
    queryKey: ["broadcast-count", segment, city],
    queryFn: () => broadcastCount({ data: { initData: getInitData(), audience } }),
    staleTime: 15_000,
  });
  const refresh = () => {
    void qc.invalidateQueries({ queryKey: ["broadcast"] });
    void qc.invalidateQueries({ queryKey: ["broadcast-count"] });
  };

  // An unsent draft survives closing the panel.
  useEffect(() => {
    try {
      const saved = localStorage.getItem("tc:broadcast-draft");
      if (saved) setText(saved);
    } catch {
      /* private mode */
    }
  }, []);
  useEffect(() => {
    try {
      localStorage.setItem("tc:broadcast-draft", text);
    } catch {
      /* private mode */
    }
  }, [text]);

  const test = useMutation({
    mutationFn: () => broadcastTest({ data: { initData: getInitData(), text, button } }),
    onSuccess: () => {
      haptic.success();
      toast.success("Пробное сообщение отправлено вам в бота");
    },
    onError: (e: unknown) => toast.error(errorText(e)),
  });
  const create = useMutation({
    mutationFn: () =>
      broadcastCreate({ data: { initData: getInitData(), text, button, audience } }),
    onSuccess: (r) => {
      haptic.success();
      toast.success(`Рассылка запущена: ${nf.format(r.total)} получателей`);
      setText("");
      refresh();
    },
    onError: (e: unknown) => toast.error(errorText(e)),
  });
  const cancel = useMutation({
    mutationFn: (id: string) => broadcastCancel({ data: { initData: getInitData(), id } }),
    onSuccess: () => {
      toast.success("Рассылка остановлена");
      refresh();
    },
    onError: (e: unknown) => toast.error(errorText(e)),
  });

  if (q.isLoading) return <p className="text-sm text-ink-muted">Загружаем рассылки…</p>;
  if (q.isError || !q.data) {
    return (
      <div className={`${CARD} p-5`} role="alert">
        <p className="text-sm text-ink-2">
          Раздел временно недоступен{q.error ? `: ${errorText(q.error)}` : "."}
        </p>
        <button type="button" onClick={() => void q.refetch()} className="btn-secondary mt-3">
          <RefreshCw className="h-4 w-4" aria-hidden="true" /> Повторить
        </button>
      </div>
    );
  }
  const d = q.data;
  const busy = d.list.some((b) => b.status === "queued" || b.status === "running");
  const n = count.data?.n ?? null;
  const canSend = !!text.trim() && !busy && !!n && d.botReady && !create.isPending;

  const start = async () => {
    if (!n) return;
    const ok = await confirmAction(
      `Отправить сообщение ${nf.format(n)} получателям? Отменить уже отправленное будет нельзя.`,
    );
    if (ok) create.mutate();
  };

  return (
    <div className="space-y-4">
      <Section
        title="Кто в боте сейчас"
        hint="Статус обновляется сам: при каждой отправке бот видит, дошло ли сообщение. Кто заблокировал бота, тому рассылка не уходит; если человек снова откроет бота, он вернётся в «активные»."
      >
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
          <Stat label="Активны" value={d.base.active} tone="text-emerald-300" />
          <Stat label="Заблокировали бота" value={d.base.blocked} tone="text-rose-300" />
          <Stat label="Отписались от рассылок" value={d.base.optedOut} />
          <Stat label="Только приложение (получат в нём)" value={d.base.never} />
        </div>
        <p className="mt-2 text-[0.75rem] text-ink-muted">
          Заблокировали: {pct(d.base.blocked, d.base.active + d.base.blocked)} от тех, кто открывал
          бота. Если после рассылки эта доля растёт, пишите реже и полезнее.
        </p>
      </Section>

      <Section
        title="Новая рассылка"
        hint="Одно сообщение всем, кто открывал бота или приложение. Кто открыл только приложение по кнопке из поста и не нажимал «Старт», того Telegram не пускает в личку: такой человек найдёт сообщение в приложении, в чате с менеджером, со значком на вкладке «Чаты». Под сообщением в Telegram всегда есть кнопка «Не присылать рассылки». Бот отправляет спокойно, около 15 сообщений в секунду, только с 11:00 до 21:00 по Москве: запущенная вечером рассылка продолжится утром."
      >
        {!d.botReady && (
          <p className="mb-3 text-sm text-amber-300">
            Бот сейчас не запущен: рассылка встанет в очередь и уйдёт, когда он заработает.
          </p>
        )}
        <div className="space-y-3">
          <Field
            label="Текст"
            hint={`${text.length} / 3500. Без откровенных слов и цен за интим: такие тексты не отправятся.`}
          >
            <textarea
              value={text}
              onChange={(e) => setText(e.target.value.slice(0, 3500))}
              rows={6}
              className={INPUT}
              placeholder="Например: в Москве на этой неделе пять новых анкет. Посмотреть можно в каталоге, запрос стоимости бесплатный и конфиденциальный."
            />
          </Field>
          <div className="grid gap-3 sm:grid-cols-3">
            <Field label="Кнопка под сообщением">
              <select
                value={button}
                onChange={(e) => setButton(e.target.value as Button)}
                className={INPUT}
              >
                {(Object.keys(BUTTON_LABEL) as Button[]).map((b) => (
                  <option key={b} value={b}>
                    {BUTTON_LABEL[b]}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Кому">
              <select
                value={segment}
                onChange={(e) => setSegment(e.target.value as Segment)}
                className={INPUT}
              >
                {d.segments.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.label} · {nf.format(s.n)}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Город">
              <select value={city} onChange={(e) => setCity(e.target.value)} className={INPUT}>
                <option value="">Все города</option>
                {d.cities.map((c) => (
                  <option key={c.city} value={c.city}>
                    {getCity(c.city)?.ru ?? c.city} · {nf.format(c.n)}
                  </option>
                ))}
              </select>
            </Field>
          </div>
          <p className="text-sm text-ink-2" aria-live="polite">
            Получателей:{" "}
            <b>{count.isFetching && n === null ? "считаем…" : n === null ? "—" : nf.format(n)}</b>
          </p>
          {busy && (
            <p className="text-sm text-amber-300">
              Сейчас идёт другая рассылка. Новую можно запустить, когда она закончится.
            </p>
          )}
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              className="btn-secondary"
              disabled={!text.trim() || test.isPending}
              onClick={() => test.mutate()}
            >
              <FlaskConical className="h-4 w-4" aria-hidden="true" />
              {test.isPending ? "Отправляем…" : "Пробная себе"}
            </button>
            <button
              type="button"
              className="btn-primary"
              disabled={!canSend}
              onClick={() => void start()}
            >
              <Send className="h-4 w-4" aria-hidden="true" />
              {create.isPending ? "Запускаем…" : `Отправить${n ? ` (${nf.format(n)})` : ""}`}
            </button>
          </div>
          <p className="text-[0.75rem] text-ink-muted">
            Фото или видео с подписью можно разослать из бота: меню → «📢 Рассылка всем».
          </p>
        </div>
      </Section>

      <Section
        title="Итоги рассылок"
        hint="Заявки и оплаты доступа от получателей за 7 дней после их сообщения."
      >
        {d.list.length === 0 ? (
          <Empty>Рассылок ещё не было.</Empty>
        ) : (
          <ul className="space-y-2">
            {d.list.map((b) => {
              const st = STATUS[b.status] ?? STATUS.done;
              const done = b.sent + (b.inApp ?? 0) + b.blocked + b.failed + b.skipped;
              return (
                <li key={b.id} className="rounded-xl border border-line p-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2 text-[0.8125rem] text-ink-muted">
                      <Badge tone={st.tone}>{st.label}</Badge>
                      {when(b.created_at)} · {b.created_by}
                    </div>
                    {(b.status === "queued" || b.status === "running") && (
                      <button
                        type="button"
                        className="btn-secondary"
                        disabled={cancel.isPending}
                        onClick={() => cancel.mutate(b.id)}
                      >
                        <Square className="h-4 w-4" aria-hidden="true" /> Остановить
                      </button>
                    )}
                  </div>
                  <p className="mt-2 line-clamp-3 whitespace-pre-line text-sm text-ink-2">
                    {b.text}
                  </p>
                  <p className="mt-2 text-[0.8125rem] text-ink-2">
                    {b.status === "running" || b.status === "queued"
                      ? `Отправлено ${nf.format(done)} из ${nf.format(b.total)} · `
                      : ""}
                    Доставлено <b>{nf.format(b.sent)}</b>
                    {b.inApp ? ` · в приложение ${nf.format(b.inApp)}` : ""}
                    {" · "}заблокировали бота {nf.format(b.blocked)}
                    {b.failed ? ` · ошибок ${nf.format(b.failed)}` : ""}
                    {b.skipped ? ` · пропущено ${nf.format(b.skipped)}` : ""}
                  </p>
                  <p className="mt-1 text-[0.8125rem] text-ink-2">
                    Заявки: <b>{nf.format(b.requests)}</b> · оплаты доступа:{" "}
                    <b>{nf.format(b.payments)}</b>
                    <span className="text-ink-muted">
                      {" "}
                      · {pct(b.requests, b.sent + (b.inApp ?? 0))} откликнулись
                    </span>
                  </p>
                </li>
              );
            })}
          </ul>
        )}
      </Section>
    </div>
  );
}

function Stat({
  label,
  value,
  tone = "text-ink",
}: {
  label: string;
  value: number;
  tone?: string;
}) {
  return (
    <div className="rounded-xl border border-line px-3 py-2.5">
      <div className={`font-serif text-2xl ${tone}`}>{nf.format(value)}</div>
      <div className="text-[0.75rem] text-ink-muted">{label}</div>
    </div>
  );
}
