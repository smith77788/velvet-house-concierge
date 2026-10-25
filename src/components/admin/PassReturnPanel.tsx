import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Check, Copy, MessageCircle, RefreshCw, Search, Send, SkipForward, X } from "lucide-react";
import { toast } from "@/lib/toast";
import {
  passFindGone,
  passMarkReturn,
  passReturnOverview,
  passSendReturns,
} from "@/lib/pass.server";
import { confirmAction, getInitData, haptic, openExternal } from "@/lib/telegram";
import { errorText } from "@/lib/error-text";
import { Badge, Empty, Section } from "./ui";

// Bringing back people who left the chat and every resource: who is gone,
// who the bot may write to, a personal one-time seat for each, a manager's
// queue for the rest, and why people leave.

const nf = new Intl.NumberFormat("ru-RU");
const pct = (a: number, b: number) => (b ? `${Math.round((a / b) * 100)}%` : "—");

export function PassReturnPanel() {
  const qc = useQueryClient();
  const q = useQuery({
    queryKey: ["pass-return"],
    queryFn: () => passReturnOverview({ data: { initData: getInitData() } }),
    staleTime: 10_000,
    // While a search runs, the numbers move by themselves.
    refetchInterval: (query) => (query.state.data?.report.scan.running ? 5_000 : false),
  });
  const refresh = () => void qc.invalidateQueries({ queryKey: ["pass-return"] });
  const fail = (e: unknown) => toast.error(errorText(e));
  const find = useMutation({
    mutationFn: () => passFindGone({ data: { initData: getInitData() } }),
    onSuccess: (r) => {
      haptic.success();
      toast.success(r.started ? "Ищем ушедших, это займёт несколько минут" : "Поиск уже идёт");
      refresh();
    },
    onError: fail,
  });
  const send = useMutation({
    mutationFn: () => passSendReturns({ data: { initData: getInitData() } }),
    onSuccess: (r) => {
      haptic.success();
      toast.success(
        `Отправлено: ${r.sent}${r.failed ? `, не доставлено: ${r.failed}` : ""}. Осталось: ${r.left}`,
      );
      refresh();
    },
    onError: fail,
  });
  const mark = useMutation({
    mutationFn: (v: { id: string; mark: "sent" | "skip" | "declined" }) =>
      passMarkReturn({ data: { initData: getInitData(), ...v } }),
    onSuccess: refresh,
    onError: fail,
  });

  if (q.isLoading) return <p className="text-sm text-ink-muted">Считаем ушедших…</p>;
  if (q.isError || !q.data) {
    return (
      <Section title="Вернуть ушедших">
        <p className="text-sm text-ink-2">Раздел временно недоступен.</p>
        <button type="button" onClick={() => void q.refetch()} className="btn-secondary mt-3">
          <RefreshCw className="h-4 w-4" aria-hidden="true" /> Повторить
        </button>
      </Section>
    );
  }
  const d = q.data;
  const r = d.report;
  const copy = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      toast.success("Текст скопирован");
    } catch {
      toast.error("Не удалось скопировать, выделите текст вручную");
    }
  };

  return (
    <div className="space-y-4">
      <Section
        title="Вернуть ушедших"
        hint="Бот может написать только тем, кто когда-то нажал в нём «Старт». Поэтому три слоя. Якорь: при входе человек одним тапом подписывается на новые анкеты своего города, и связь не теряется. Мягкий выход: когда такой человек уходит из чата, бот один раз спрашивает почему и держит за ним личное место 14 дней. Обратная дверь: бот сам находит ушедших из списков и возвращает их по личной одноразовой ссылке."
        actions={
          d.owner ? (
            <button
              type="button"
              className="btn-secondary"
              disabled={find.isPending || r.scan.running}
              onClick={() => find.mutate()}
            >
              <Search className="h-4 w-4" aria-hidden="true" />
              {r.scan.running ? "Ищем…" : "Найти ушедших"}
            </button>
          ) : undefined
        }
      >
        {r.scan.startedAt ? (
          <p className="mb-3 text-[0.8125rem] text-ink-2">
            {r.scan.running
              ? `Проверено ${nf.format(r.scan.checked)} из ${nf.format(r.scan.total)}, ушли ${nf.format(r.scan.gone)}…`
              : `Последняя проверка ${new Date(r.scan.finishedAt ?? r.scan.startedAt).toLocaleString("ru-RU")}: из ${nf.format(r.scan.total)} человек ушли ${nf.format(r.scan.gone)}.`}
          </p>
        ) : (
          <p className="mb-3 text-[0.8125rem] text-ink-muted">
            Ещё не искали. Нажмите «Найти ушедших»: бот сверит всех из списков с чатом и ресурсами.
          </p>
        )}
        <div className="flex flex-wrap gap-2">
          <Badge tone={r.gone.total ? "warn" : "muted"}>Ушли: {nf.format(r.gone.total)}</Badge>
          <Badge tone={r.gone.reachable ? "brand" : "muted"}>
            Бот может написать: {nf.format(r.gone.reachable)}
          </Badge>
          <Badge tone="muted">Только через менеджера: {nf.format(r.gone.byUsername)}</Badge>
          <Badge tone="muted">Недоступны: {nf.format(r.gone.unreachable)}</Badge>
          <Badge tone={r.anchors ? "ok" : "muted"}>Якорей: {nf.format(r.anchors)}</Badge>
          {r.money.people > 0 && (
            <Badge tone={r.money.paid ? "ok" : "muted"}>
              Из {nf.format(r.money.people)} вернувшихся: заявки {nf.format(r.money.requests)},
              оплатили доступ {nf.format(r.money.paid)}
            </Badge>
          )}
        </div>
        {r.gone.unreachable > 0 && (
          <p className="mt-2 text-[0.75rem] text-ink-muted">
            «Недоступны»: ни разу не открывали бота и без @username. Законного способа написать им
            нет, мы их не трогаем. Чтобы таких больше не появлялось, работает якорь.
          </p>
        )}

        <div className="mt-4 overflow-x-auto">
          <table className="w-full text-[0.8125rem]">
            <thead className="text-ink-muted">
              <tr className="text-left">
                <th className="py-1.5 pr-3 font-medium">За 90 дней</th>
                <th className="py-1.5 pr-3 font-medium">Отправлено</th>
                <th className="py-1.5 font-medium">Вернулись</th>
              </tr>
            </thead>
            <tbody className="text-ink-2">
              {[
                { label: "Мягкий выход", x: { sent: r.exits.notes, returned: r.exits.returned } },
                { label: "Возврат ботом", x: r.returns.bot },
                { label: "Возврат менеджером", x: r.returns.manual },
              ].map(({ label, x }) => (
                <tr key={label} className="border-t border-line">
                  <td className="py-1.5 pr-3">{label}</td>
                  <td className="py-1.5 pr-3">{nf.format(x.sent)}</td>
                  <td className="py-1.5">
                    {nf.format(x.returned)}{" "}
                    <span className="text-ink-muted">{pct(x.returned, x.sent)}</span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {r.exits.reasons.length > 0 && (
          <p className="mt-2 text-[0.8125rem] text-ink-2">
            Почему уходят:{" "}
            {r.exits.reasons.map((x) => `${x.reason.toLowerCase()} ${nf.format(x.n)}`).join(", ")}.
            {r.exits.reasons[0]?.reason === "Слишком много сообщений" &&
              " Главная причина в частоте: стоит реже писать в чат."}
          </p>
        )}
      </Section>

      {d.owner && (
        <Section
          title="Возврат ботом"
          hint={`Ушедшим, кому бот вправе писать. Одно личное сообщение со ссылкой только для этого человека: один вход в чат без заявки, 7 дней. Не больше ${d.botDaily} в день, повтор не раньше чем через 60 дней, у каждого кнопка «Не писать мне».`}
          actions={
            <button
              type="button"
              className="btn-primary"
              disabled={send.isPending || r.readyBot === 0}
              onClick={async () => {
                const n = Math.min(r.readyBot, d.botDaily);
                if (await confirmAction(`Бот отправит личное место ${n} людям. Продолжить?`))
                  send.mutate();
              }}
            >
              <Send className="h-4 w-4" aria-hidden="true" />
              {send.isPending ? "Отправляем…" : `Вернуть (${nf.format(r.readyBot)})`}
            </button>
          }
        >
          <p className="text-[0.8125rem] text-ink-muted">
            Сначала нажмите «Найти ушедших», потом «Вернуть». Кто вернётся по своей ссылке, будет
            засчитан сам.
          </p>
        </Section>
      )}

      <Section
        title="Личные сообщения менеджера"
        hint={`Ушедшим, кто ни разу не открывал бота, но у кого есть @username. Пишете со своего Telegram, текст уже набран, ссылка в нём личная и одноразовая. Не больше ${d.manual.cap} в день, чтобы Telegram не счёл это спамом.`}
        actions={
          <Badge tone="muted">
            Сегодня: {d.manual.doneToday} из {d.manual.cap}
          </Badge>
        }
      >
        {d.manual.items.length === 0 ? (
          <Empty>
            {d.manual.doneToday >= d.manual.cap
              ? "На сегодня всё. Завтра здесь будут следующие."
              : "Некому писать: ушедших с @username, которым ещё не писали, нет. Запустите «Найти ушедших»."}
          </Empty>
        ) : (
          <ul className="space-y-3">
            {d.manual.items.map((it) => (
              <li key={it.seatId} className="rounded-xl border border-line p-3">
                <span className="font-medium text-ink">@{it.username}</span>
                <p className="mt-2 whitespace-pre-line text-[0.8125rem] text-ink-2">{it.text}</p>
                <div className="mt-3 flex flex-wrap gap-2">
                  <button
                    type="button"
                    className="btn-primary"
                    onClick={() => openExternal(it.chatUrl)}
                  >
                    <MessageCircle className="h-4 w-4" aria-hidden="true" /> Открыть чат
                  </button>
                  <button
                    type="button"
                    className="btn-secondary"
                    onClick={() => void copy(it.text)}
                  >
                    <Copy className="h-4 w-4" aria-hidden="true" /> Текст
                  </button>
                  <button
                    type="button"
                    className="btn-secondary"
                    disabled={mark.isPending}
                    onClick={() => mark.mutate({ id: it.seatId, mark: "sent" })}
                  >
                    <Check className="h-4 w-4" aria-hidden="true" /> Отправил
                  </button>
                  <button
                    type="button"
                    className="btn-secondary"
                    disabled={mark.isPending}
                    onClick={() => mark.mutate({ id: it.seatId, mark: "skip" })}
                  >
                    <SkipForward className="h-4 w-4" aria-hidden="true" /> Пропустить
                  </button>
                  <button
                    type="button"
                    className="btn-secondary"
                    disabled={mark.isPending}
                    onClick={() => mark.mutate({ id: it.seatId, mark: "declined" })}
                  >
                    <X className="h-4 w-4" aria-hidden="true" /> Ответил «нет»
                  </button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </Section>
    </div>
  );
}
