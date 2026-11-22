import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Check,
  Copy,
  KeyRound,
  MessageCircle,
  RefreshCw,
  Send,
  SkipForward,
  X,
} from "lucide-react";
import { toast } from "@/lib/toast";
import { baseReturnMark, baseReturnOverview, baseReturnSendBot } from "@/lib/base-return.server";
import { confirmAction, getInitData, haptic, openExternal } from "@/lib/telegram";
import { errorText } from "@/lib/error-text";
import { Badge, CARD, Empty, Section } from "./ui";

// «Возврат из базы»: every person of the agency's base gets a personal link
// to the bot, sent only where Telegram allows it (the bot to people who opened
// it before, a manager's own message to everyone else, a few dozen a day).

const nf = new Intl.NumberFormat("ru-RU");
const pct = (a: number, b: number) => (b ? `${Math.round((a / b) * 100)}%` : "—");

export function BaseReturnPanel() {
  const qc = useQueryClient();
  const q = useQuery({
    queryKey: ["base-return"],
    queryFn: () => baseReturnOverview({ data: { initData: getInitData() } }),
    staleTime: 20_000,
  });
  const refresh = () => void qc.invalidateQueries({ queryKey: ["base-return"] });
  const mark = useMutation({
    mutationFn: (v: { id: string; mark: "sent" | "skip" | "declined" }) =>
      baseReturnMark({ data: { initData: getInitData(), ...v } }),
    onSuccess: () => {
      haptic.success();
      refresh();
    },
    onError: (e: unknown) => toast.error(errorText(e)),
  });
  const sendBot = useMutation({
    mutationFn: () => baseReturnSendBot({ data: { initData: getInitData() } }),
    onSuccess: (r) => {
      haptic.success();
      toast.success(
        `Отправлено: ${r.sent}${r.failed ? `, не доставлено: ${r.failed}` : ""}. Осталось: ${r.left}`,
      );
      refresh();
    },
    onError: (e: unknown) => toast.error(errorText(e)),
  });

  if (q.isLoading) return <p className="text-sm text-ink-muted">Загружаем базу…</p>;
  if (q.isError || !q.data) {
    return (
      <div className={`${CARD} p-5`} role="alert">
        <p className="text-sm text-ink-2">Раздел временно недоступен.</p>
        <button type="button" onClick={() => void q.refetch()} className="btn-secondary mt-3">
          <RefreshCw className="h-4 w-4" aria-hidden="true" /> Повторить
        </button>
      </div>
    );
  }
  const d = q.data;
  const copy = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      toast.success("Текст скопирован");
    } catch {
      toast.error("Не удалось скопировать, выделите текст вручную");
    }
  };
  const rows = [
    { label: "Через бота", r: d.report.bot },
    { label: "Лично от менеджера", r: d.report.manual },
    { label: "Повтор через бота", r: d.report.repeat.bot },
    { label: "Повтор лично", r: d.report.repeat.manual },
  ];

  return (
    <div className="space-y-4">
      <Section
        title="Возврат клиентов из базы"
        hint="Каждый человек из базы получает свой личный вход в бота. Когда он его открывает, бот узнаёт его, а вам сразу приходит уведомление. Без рекламы и без массовых рассылок: пишем только там, где Telegram это разрешает. Первыми идут постоянные гости, у которых по их обычному ритму подошло время следующего вечера."
      >
        {!d.botReady && (
          <p className="mb-3 text-sm text-amber-300">
            Бот сейчас не запущен, поэтому ссылки не готовятся. Проверьте /status.
          </p>
        )}
        <div className="overflow-x-auto">
          <table className="w-full text-[0.8125rem]">
            <thead className="text-ink-muted">
              <tr className="text-left">
                <th className="py-1.5 pr-3 font-medium">За 90 дней</th>
                <th className="py-1.5 pr-3 font-medium">Отправлено</th>
                <th className="py-1.5 pr-3 font-medium">Открыли</th>
                <th className="py-1.5 pr-3 font-medium">Заявки</th>
                <th className="py-1.5 pr-3 font-medium">Оплатили</th>
                <th className="py-1.5 font-medium">Отказ</th>
              </tr>
            </thead>
            <tbody className="text-ink-2">
              {rows.map(({ label, r }) => (
                <tr key={label} className="border-t border-line">
                  <td className="py-1.5 pr-3">{label}</td>
                  <td className="py-1.5 pr-3">{nf.format(r.sent)}</td>
                  <td className="py-1.5 pr-3">
                    {nf.format(r.opened)}{" "}
                    <span className="text-ink-muted">{pct(r.opened, r.sent)}</span>
                  </td>
                  <td className="py-1.5 pr-3">{nf.format(r.requests)}</td>
                  <td className="py-1.5 pr-3">{nf.format(r.paid)}</td>
                  <td className="py-1.5">
                    {nf.format(r.declined + r.blocked)}{" "}
                    <span className="text-ink-muted">{pct(r.declined + r.blocked, r.sent)}</span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="mt-2 text-[0.75rem] text-ink-muted">
          Если отказов больше 10%, остановитесь и смягчите текст: жалобы на спам опасны для бота и
          аккаунта.
        </p>
      </Section>

      {d.owner && (
        <Section
          title="Через бота"
          hint={`Тем, кто уже когда-то открывал этого бота: ему Telegram разрешает писать им. Не больше ${d.botDaily} в день, у каждого кнопка «Не писать мне». Постоянным гостям («Пора повторить») бот напоминает и сам, по их ритму, до 30 в день; выключается в «Автоответах».`}
          actions={
            <button
              type="button"
              className="btn-primary"
              disabled={
                sendBot.isPending || !d.botReady || d.eligible.bot + d.eligible.repeatBot === 0
              }
              onClick={async () => {
                const n = Math.min(d.eligible.bot + d.eligible.repeatBot, d.botDaily);
                if (await confirmAction(`Бот отправит личный вход ${n} гостям. Продолжить?`))
                  sendBot.mutate();
              }}
            >
              <Send className="h-4 w-4" aria-hidden="true" />
              {sendBot.isPending ? "Отправляем…" : "Отправить"}
            </button>
          }
        >
          <div className="flex flex-wrap gap-2">
            <Badge tone={d.eligible.repeatBot ? "brand" : "muted"}>
              Пора повторить: {nf.format(d.eligible.repeatBot)}
            </Badge>
            <Badge tone={d.eligible.bot ? "brand" : "muted"}>
              Давно не были: {nf.format(d.eligible.bot)}
            </Badge>
          </div>
        </Section>
      )}

      <Section
        title="Лично от менеджера"
        hint={`Тем, кто бота ещё не открывал. Пишете со своего Telegram, как человек, которого клиент знает: кнопка открывает чат, текст уже набран. Не больше ${d.queue.cap} в день, чтобы Telegram не счёл это спамом.`}
        actions={
          <Badge tone="muted">
            Сегодня: {d.queue.doneToday} из {d.queue.cap} · в базе ещё{" "}
            {nf.format(d.eligible.manual + d.eligible.repeatManual)}
          </Badge>
        }
      >
        {d.queue.items.length === 0 ? (
          <Empty>
            {d.queue.doneToday >= d.queue.cap
              ? "На сегодня всё. Завтра здесь будут следующие."
              : "Некому писать: в базе нет людей с @username или телефоном, которым ещё не писали. Загрузите базу в «Клиентах» через импорт."}
          </Empty>
        ) : (
          <ul className="space-y-3">
            {d.queue.items.map((it) => (
              <li key={it.id} className="rounded-xl border border-line p-3">
                <div className="flex flex-wrap items-center gap-2">
                  <KeyRound className="h-4 w-4 text-brand-2" aria-hidden="true" />
                  <span className="font-medium text-ink">{it.name || "Без имени"}</span>
                  {it.kind === "repeat" && <Badge tone="brand">Постоянный гость</Badge>}
                  {it.username && <span className="text-ink-muted">@{it.username}</span>}
                  {!it.username && it.phone && <span className="text-ink-muted">{it.phone}</span>}
                </div>
                <p className="mt-2 whitespace-pre-line text-[0.8125rem] text-ink-2">{it.text}</p>
                <div className="mt-3 flex flex-wrap gap-2">
                  {it.chatUrl && (
                    <button
                      type="button"
                      className="btn-primary"
                      onClick={() => {
                        if (!it.username) void copy(it.text);
                        openExternal(it.chatUrl!);
                      }}
                    >
                      <MessageCircle className="h-4 w-4" aria-hidden="true" /> Открыть чат
                    </button>
                  )}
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
                    onClick={() => mark.mutate({ id: it.id, mark: "sent" })}
                  >
                    <Check className="h-4 w-4" aria-hidden="true" /> Отправил
                  </button>
                  <button
                    type="button"
                    className="btn-secondary"
                    disabled={mark.isPending}
                    onClick={() => mark.mutate({ id: it.id, mark: "skip" })}
                  >
                    <SkipForward className="h-4 w-4" aria-hidden="true" /> Пропустить
                  </button>
                  <button
                    type="button"
                    className="btn-secondary"
                    disabled={mark.isPending}
                    onClick={() => mark.mutate({ id: it.id, mark: "declined" })}
                  >
                    <X className="h-4 w-4" aria-hidden="true" /> Ответил «нет»
                  </button>
                </div>
                {!it.username && (
                  <p className="mt-2 text-[0.75rem] text-ink-muted">
                    По номеру Telegram не подставляет текст: он скопирован, вставьте его в чат.
                  </p>
                )}
              </li>
            ))}
          </ul>
        )}
      </Section>

      <Section
        title="Бесплатный приём: истории"
        hint="Клиенты, у которых сохранён номер менеджера, видят его истории в Telegram вверху списка чатов. Публикуйте 1–2 истории в день с аккаунта менеджера: новые анкеты без откровенных фото, отзывы, «сегодня свободны». Это не сообщение, на него нельзя пожаловаться как на спам, а клиент сам вспоминает о вас."
      >
        <p className="text-[0.8125rem] text-ink-muted">
          В истории добавьте ссылку на бота (нужен Telegram Premium) или ник бота текстом.
        </p>
      </Section>
    </div>
  );
}
