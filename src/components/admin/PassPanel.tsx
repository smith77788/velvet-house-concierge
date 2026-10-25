import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Clapperboard, DoorOpen, Pin, Plus, RefreshCw, Trash2, Upload } from "lucide-react";
import { toast } from "@/lib/toast";
import {
  passAddList,
  passAddResource,
  passDeleteList,
  passOpenPremiere,
  passOverview,
  passShowcase,
  passToggleResource,
} from "@/lib/pass.server";
import { confirmAction, getInitData, haptic } from "@/lib/telegram";
import { errorText } from "@/lib/error-text";
import { Badge, Empty, Field, INPUT, Section } from "./ui";

// «Пропуск по списку»: chat members who agreed to invitations get into the
// agency's channels and groups by themselves, without a mailing: at once
// (door), all together when enough have gathered (premiere), and the welcome
// asks their city and opens that city's catalogue (handshake).

const nf = new Intl.NumberFormat("ru-RU");
const pct = (a: number, b: number) => (b ? `${Math.round((a / b) * 100)}%` : "—");

export function PassPanel() {
  const qc = useQueryClient();
  const q = useQuery({
    queryKey: ["pass"],
    queryFn: () => passOverview({ data: { initData: getInitData() } }),
    staleTime: 20_000,
  });
  const refresh = () => void qc.invalidateQueries({ queryKey: ["pass"] });
  const [text, setText] = useState("");
  const [title, setTitle] = useState("");
  const [basis, setBasis] = useState<string | null>(null);
  const [consent, setConsent] = useState(false);
  const [ref, setRef] = useState("");
  const [premiere, setPremiere] = useState(false);
  const [quorum, setQuorum] = useState("");
  const [opensAt, setOpensAt] = useState("");
  const [chat, setChat] = useState("");
  const fail = (e: unknown) => toast.error(errorText(e));

  const addList = useMutation({
    mutationFn: () =>
      passAddList({
        data: {
          initData: getInitData(),
          title,
          basis: basis ?? q.data?.defaultBasis ?? "",
          text,
          consent: true as const,
        },
      }),
    onSuccess: (r) => {
      haptic.success();
      toast.success(
        `Принято: ${nf.format(r.added)} человек` +
          (r.unmatched ? `. Без Telegram в базе: ${nf.format(r.unmatched)}` : ""),
      );
      setText("");
      setTitle("");
      setConsent(false);
      refresh();
    },
    onError: fail,
  });
  const addRes = useMutation({
    mutationFn: () =>
      passAddResource({
        data: {
          initData: getInitData(),
          ref,
          quorum: premiere && Number(quorum) >= 2 ? Math.round(Number(quorum)) : null,
          // datetime-local is the viewer's own time; the server stores the instant.
          opensAt: premiere && opensAt ? new Date(opensAt).toISOString() : null,
        },
      }),
    onSuccess: (r) => {
      haptic.success();
      toast.success(
        r.quorum || r.opensAt ? `Премьера «${r.title}»: сбор начался` : `«${r.title}» подключён`,
      );
      setRef("");
      setPremiere(false);
      setQuorum("");
      setOpensAt("");
      refresh();
    },
    onError: fail,
  });
  const toggle = useMutation({
    mutationFn: (v: { id: string; active: boolean }) =>
      passToggleResource({ data: { initData: getInitData(), ...v } }),
    onSuccess: refresh,
    onError: fail,
  });
  const showcase = useMutation({
    mutationFn: () => passShowcase({ data: { initData: getInitData(), chat } }),
    onSuccess: (r) => {
      haptic.success();
      toast.success(r.updated ? "Витрина обновлена" : "Витрина опубликована и закреплена");
      refresh();
    },
    onError: fail,
  });
  const openNow = useMutation({
    mutationFn: (id: string) => passOpenPremiere({ data: { initData: getInitData(), id } }),
    onSuccess: () => {
      haptic.success();
      toast.success("Открываем: всех записавшихся впустим за пару минут");
      setTimeout(refresh, 3000);
    },
    onError: fail,
  });
  const delList = useMutation({
    mutationFn: (id: string) => passDeleteList({ data: { initData: getInitData(), id } }),
    onSuccess: refresh,
    onError: fail,
  });

  if (q.isLoading) return <p className="text-sm text-ink-muted">Загружаем пропуска…</p>;
  if (q.isError || !q.data) {
    return (
      <Section title="Пропуск по списку">
        <p className="text-sm text-ink-2">Раздел временно недоступен.</p>
        <button type="button" onClick={() => void q.refetch()} className="btn-secondary mt-3">
          <RefreshCw className="h-4 w-4" aria-hidden="true" /> Повторить
        </button>
      </Section>
    );
  }
  const d = q.data;
  const r = d.report;
  const active = r.resources.filter((x) => x.active);
  const totalList = r.lists.reduce((a, l) => a + l.total, 0);
  const totalCame = r.lists.reduce((a, l) => a + l.came, 0);

  const readFile = async (f: File | undefined) => {
    if (!f) return;
    if (f.size > 5 * 1024 * 1024) return toast.error("Файл больше 5 МБ");
    setText(await f.text());
    if (!title) setTitle(f.name.replace(/\.[a-z0-9]+$/i, ""));
  };

  return (
    <div className="space-y-4">
      <Section
        title="Пропуск по списку"
        hint="Без рассылок. Единственный момент, когда Telegram разрешает боту написать незнакомому человеку, это его заявка на вступление. На нём всё и построено. Один закреплённый пост в чате: кто из списка нажал, тот сразу внутри. Новый ресурс можно открыть премьерой: заявки копятся, счётчик в посте растёт и сам зовёт остальных, а потом все входят одновременно, и внутри с первой минуты живо. В приветствии один вопрос, город, и ответ сразу открывает анкеты этого города. Остальных впускает менеджер одной кнопкой."
      >
        <div className="flex flex-wrap gap-2">
          <Badge tone={totalList ? "brand" : "muted"}>В списках: {nf.format(totalList)}</Badge>
          <Badge tone={totalCame ? "ok" : "muted"}>
            Пришли: {nf.format(totalCame)} {totalList ? `(${pct(totalCame, totalList)})` : ""}
          </Badge>
          <Badge tone="muted">Ресурсов: {active.length}</Badge>
          <Badge tone={r.showcases ? "ok" : "warn"}>
            {r.showcases ? "Витрина в чате есть" : "Витрины в чате нет"}
          </Badge>
          {r.answered > 0 && (
            <Badge tone="ok">
              Назвали город: {nf.format(r.answered)}, потом открыли бота или каталог:{" "}
              {nf.format(r.cameToBot)}
            </Badge>
          )}
          {r.money.people > 0 && (
            <Badge tone={r.money.paid ? "ok" : "muted"}>
              {`Из ${nf.format(r.money.people)} вошедших: заявки ${nf.format(r.money.requests)} (${pct(r.money.requests, r.money.people)}), оплатили доступ ${nf.format(r.money.paid)}`}
            </Badge>
          )}
          {r.quiet > 0 && <Badge tone="muted">Попросили не писать: {nf.format(r.quiet)}</Badge>}
        </div>
        {r.cities.length > 0 && (
          <p className="mt-2 text-[0.75rem] text-ink-muted">
            Города:{" "}
            {r.cities
              .slice(0, 6)
              .map((c) => `${c.city} ${nf.format(c.n)}`)
              .join(", ")}
            . Анкеты в этих городах сейчас нужнее всего.
          </p>
        )}

        {r.resources.length === 0 ? (
          <div className="mt-4">
            <Empty>Пока нет ни одного ресурса. Подключите первый канал или группу ниже.</Empty>
          </div>
        ) : (
          <div className="mt-4 overflow-x-auto">
            <table className="w-full text-[0.8125rem]">
              <thead className="text-ink-muted">
                <tr className="text-left">
                  <th className="py-1.5 pr-3 font-medium">Ресурс</th>
                  <th className="py-1.5 pr-3 font-medium">По списку</th>
                  <th className="py-1.5 pr-3 font-medium">Менеджер</th>
                  <th className="py-1.5 pr-3 font-medium">Остались</th>
                  <th className="py-1.5 pr-3 font-medium">Вышли</th>
                  <th className="py-1.5 pr-3 font-medium">Ждут</th>
                  {d.owner && <th className="py-1.5 font-medium" />}
                </tr>
              </thead>
              <tbody className="text-ink-2">
                {r.resources.map((x) => (
                  <tr key={x.id} className="border-t border-line">
                    <td className="py-1.5 pr-3">
                      {x.title}
                      {!x.active && <span className="text-ink-muted"> · выключен</span>}
                      {x.openedAt === null && (x.quorum !== null || x.opensAt !== null) && (
                        <span className="block text-[0.75rem] text-brand-2">
                          Премьера: записались {nf.format(x.gatheringNow)}
                          {x.quorum ? ` из ${nf.format(x.quorum)}` : ""}
                          {x.opensAt
                            ? `, откроется ${new Date(x.opensAt).toLocaleString("ru-RU", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })}`
                            : ""}
                          {d.owner && (
                            <button
                              type="button"
                              className="ml-2 underline"
                              disabled={openNow.isPending}
                              onClick={async () => {
                                if (
                                  await confirmAction(
                                    `Открыть «${x.title}» сейчас и впустить всех ${x.gatheringNow} записавшихся?`,
                                  )
                                )
                                  openNow.mutate(x.id);
                              }}
                            >
                              Открыть сейчас
                            </button>
                          )}
                        </span>
                      )}
                    </td>
                    <td className="py-1.5 pr-3">{nf.format(x.byList)}</td>
                    <td className="py-1.5 pr-3">{nf.format(x.byManager)}</td>
                    <td className="py-1.5 pr-3">{nf.format(x.stayed)}</td>
                    <td className="py-1.5 pr-3">
                      {nf.format(x.left)}{" "}
                      <span className="text-ink-muted">{pct(x.left, x.byList + x.byManager)}</span>
                    </td>
                    <td className="py-1.5 pr-3">{nf.format(x.held)}</td>
                    {d.owner && (
                      <td className="py-1.5">
                        <button
                          type="button"
                          className="text-[0.75rem] text-ink-muted underline"
                          disabled={toggle.isPending}
                          onClick={() => toggle.mutate({ id: x.id, active: !x.active })}
                        >
                          {x.active ? "Выключить" : "Включить"}
                        </button>
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <p className="mt-2 text-[0.75rem] text-ink-muted">
          Если больше трети вошедших выходят, ресурс не оправдывает ожиданий: поменяйте его описание
          в витрине или содержание. Результат также по команде /pass в боте.
        </p>
      </Section>

      {d.owner && (
        <>
          <Section
            title="1. Список участников"
            hint="Вставьте или загрузите файл: Telegram ID, @username, ссылки t.me, или экспорт чата из Telegram Desktop (result.json). Телефоны и почту бот узнает, только если они уже есть в базе клиентов. Можно также прислать файл боту с подписью /pass."
          >
            <div className="space-y-3">
              <Field label="Название списка">
                <input
                  className={INPUT}
                  value={title}
                  maxLength={120}
                  placeholder="Например: Участники основного чата"
                  onChange={(e) => setTitle(e.target.value)}
                />
              </Field>
              <Field label="Список">
                <textarea
                  className={`${INPUT} min-h-32 font-mono text-[0.8125rem]`}
                  value={text}
                  placeholder={"123456789\n@username\nt.me/username"}
                  onChange={(e) => setText(e.target.value)}
                />
              </Field>
              <label className="btn-secondary cursor-pointer">
                <Upload className="h-4 w-4" aria-hidden="true" /> Загрузить файл
                <input
                  type="file"
                  accept=".txt,.csv,.json,.tsv,text/plain,application/json"
                  className="sr-only"
                  onChange={(e) => void readFile(e.target.files?.[0])}
                />
              </label>
              <Field
                label="Где и как дано согласие"
                hint="Хранится вместе со списком как основание по 152-ФЗ."
              >
                <input
                  className={INPUT}
                  value={basis ?? d.defaultBasis}
                  maxLength={500}
                  onChange={(e) => setBasis(e.target.value)}
                />
              </Field>
              <label className="flex items-start gap-2 text-[0.8125rem] text-ink-2">
                <input
                  type="checkbox"
                  className="mt-0.5"
                  checked={consent}
                  onChange={(e) => setConsent(e.target.checked)}
                />
                Подтверждаю: все в этом списке совершеннолетние и дали согласие на приглашения в
                наши проекты.
              </label>
              <button
                type="button"
                className="btn-primary"
                disabled={!consent || !text.trim() || addList.isPending}
                onClick={() => addList.mutate()}
              >
                <Plus className="h-4 w-4" aria-hidden="true" />
                {addList.isPending ? "Сохраняем…" : "Добавить список"}
              </button>
            </div>
            {r.lists.length > 0 && (
              <ul className="mt-4 space-y-2">
                {r.lists.map((l) => (
                  <li
                    key={l.id}
                    className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-line px-3 py-2 text-[0.8125rem]"
                  >
                    <span className="text-ink">
                      {l.title}{" "}
                      <span className="text-ink-muted">
                        {`· пришли ${nf.format(l.came)} из ${nf.format(l.total)} (${pct(l.came, l.total)}) · ${new Date(l.createdAt).toLocaleDateString("ru-RU")}`}
                      </span>
                    </span>
                    <button
                      type="button"
                      className="text-ink-muted"
                      aria-label="Удалить список"
                      disabled={delList.isPending}
                      onClick={async () => {
                        if (
                          await confirmAction(
                            "Удалить список? Эти люди больше не будут входить без ожидания.",
                          )
                        )
                          delList.mutate(l.id);
                      }}
                    >
                      <Trash2 className="h-4 w-4" aria-hidden="true" />
                    </button>
                  </li>
                ))}
              </ul>
            )}
            <p className="mt-2 text-[0.75rem] text-ink-muted">
              Списки удаляются сами через 180 дней, история входов через год.
            </p>
          </Section>

          <Section
            title="2. Ресурсы"
            hint="Проще всего: сделайте бота администратором канала или группы с правом «Добавлять участников», и он сам пришлёт вам в Telegram карточку «Сделать ресурсом / Премьера / Повесить витрину». Или укажите @имя или ID здесь."
          >
            <div className="flex flex-wrap gap-2">
              <input
                className={`${INPUT} max-w-sm`}
                value={ref}
                placeholder="@channel или -1001234567890"
                onChange={(e) => setRef(e.target.value)}
              />
              <button
                type="button"
                className="btn-primary"
                disabled={
                  !ref.trim() ||
                  addRes.isPending ||
                  !d.bot ||
                  (premiere && Number(quorum) < 2 && !opensAt)
                }
                onClick={() => addRes.mutate()}
              >
                <DoorOpen className="h-4 w-4" aria-hidden="true" />
                {addRes.isPending ? "Проверяем…" : premiere ? "Начать сбор" : "Подключить"}
              </button>
            </div>
            <label className="mt-3 flex items-start gap-2 text-[0.8125rem] text-ink-2">
              <input
                type="checkbox"
                className="mt-0.5"
                checked={premiere}
                onChange={(e) => setPremiere(e.target.checked)}
              />
              <span>
                <Clapperboard className="mr-1 inline h-4 w-4" aria-hidden="true" />
                Открыть премьерой: сначала собрать людей, потом впустить всех сразу. Подходит для
                нового ресурса, и как бесплатная проверка спроса до того, как его наполнять.
              </span>
            </label>
            {premiere && (
              <div className="mt-3 grid gap-3 sm:grid-cols-2">
                <Field label="Открыть, когда запишутся" hint="Человек из списка. Можно пусто.">
                  <input
                    className={INPUT}
                    inputMode="numeric"
                    value={quorum}
                    placeholder="50"
                    onChange={(e) => setQuorum(e.target.value.replace(/\D/g, ""))}
                  />
                </Field>
                <Field label="Или открыть в это время" hint="Что наступит раньше.">
                  <input
                    className={INPUT}
                    type="datetime-local"
                    value={opensAt}
                    onChange={(e) => setOpensAt(e.target.value)}
                  />
                </Field>
              </div>
            )}
            {!d.bot && (
              <p className="mt-2 text-sm text-amber-300">
                Бот сейчас не запущен. Проверьте /status.
              </p>
            )}
          </Section>

          <Section
            title="3. Витрина в чате"
            hint="Один пост в вашем чате с кнопками на все ресурсы, бот закрепит его без звука. При изменении ресурсов он обновится сам. Если сделать бота администратором чата, он сам предложит повесить витрину одной кнопкой."
          >
            <div className="flex flex-wrap gap-2">
              <input
                className={`${INPUT} max-w-sm`}
                value={chat}
                placeholder="@ваш_чат или -1001234567890"
                onChange={(e) => setChat(e.target.value)}
              />
              <button
                type="button"
                className="btn-primary"
                disabled={!chat.trim() || showcase.isPending || active.length === 0 || !d.bot}
                onClick={() => showcase.mutate()}
              >
                <Pin className="h-4 w-4" aria-hidden="true" />
                {showcase.isPending ? "Публикуем…" : "Опубликовать"}
              </button>
            </div>
            {active.length > 0 && (
              <ul className="mt-3 space-y-1 text-[0.75rem] text-ink-muted">
                {active.map((x) => (
                  <li key={x.id}>
                    {x.title}: <span className="select-all">{x.inviteLink}</span>
                  </li>
                ))}
              </ul>
            )}
          </Section>
        </>
      )}
    </div>
  );
}
