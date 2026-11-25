import { useRef, useState, type ReactNode } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ArrowDown,
  BarChart3,
  ArrowUp,
  Clock,
  Pencil,
  Plus,
  RotateCcw,
  Trash2,
  type LucideIcon,
  CalendarCheck,
  MessageSquareText,
  UserRound,
  Users,
  Zap,
} from "lucide-react";
import {
  adminAutoMessages,
  adminSaveAutoMessage,
  type AdminAutoMessages,
} from "@/lib/admin.server";
import { crmSetTemplates, crmTemplates } from "@/lib/crm.server";
import { DEFAULT_REPLY_TEMPLATES, fillTemplate, REPLY_PLACEHOLDERS } from "@/lib/reply-templates";
import { plainBrandName } from "@/lib/brand-name";
import { useI18n } from "@/lib/i18n";
import { getInitData } from "@/lib/telegram";
import { addDays, formatDay, todayKey } from "@/lib/calendar";
import { errorText } from "@/lib/error-text";
import { toast } from "@/lib/toast";
import type { EditableTextKey, ToggleKey } from "@/server/auto-messages";
import { CARD, INPUT } from "./ui";

// «Автоответы»: everything the bot writes on its own, in the order a guest
// meets it, each with when it goes out, an on/off switch and its Russian
// text; then the manager's one-tap phrases. One screen instead of /set
// commands and texts hidden in code.

type Text = { key: EditableTextKey; label?: string; placeholders?: string[]; plain?: boolean };

type Item = {
  id: string;
  title: string;
  when: string;
  toggle?: ToggleKey;
  texts?: Text[];
  note?: string;
};

type Group = { id: string; title: string; hint: string; icon: LucideIcon; items: Item[] };

const GROUPS: Group[] = [
  {
    id: "request",
    title: "По заявке",
    hint: "Гость видит эти сообщения в боте, пока заявка идёт от отправки до встречи и после неё.",
    icon: CalendarCheck,
    items: [
      {
        id: "received",
        title: "Заявка принята",
        when: "Сразу, как только гость отправил заявку.",
        texts: [{ key: "received" }],
        note: "Под текстом бот сам добавляет, о какой анкете и городе заявка.",
      },
      {
        id: "price_requested",
        title: "Запрос стоимости",
        when: "Когда гость нажал «Узнать стоимость» в анкете.",
        texts: [{ key: "price_requested" }],
        note: "Если у анкеты указана цена «от», бот добавит её строкой ниже.",
      },
      {
        id: "wait",
        title: "Мы не забыли о вас",
        when: "Если за 30 минут после заявки менеджер ещё не ответил.",
        toggle: "wait_notice",
        texts: [
          { key: "wait", label: "В рабочее время" },
          { key: "wait_night", label: "В нерабочее время", placeholders: ["{часы}"] },
        ],
      },
      {
        id: "silent",
        title: "Клиент замолчал после ответа",
        when: "Через сутки после ответа менеджера, если клиент не ответил, а заявка открыта. Днём, один раз на заявку.",
        toggle: "silent_notice",
        texts: [],
        note: "Под сообщением кнопки «Подходит», «Другая дата» и «Есть вопрос»: клиенту достаточно одного нажатия.",
      },
      {
        id: "in_progress",
        title: "Заявка в работе",
        when: "Когда менеджер взял заявку в работу (если гость не получил «Заявка принята» минуту назад).",
        texts: [{ key: "in_progress" }],
      },
      {
        id: "eve",
        title: "Напоминание накануне",
        when: "Днём накануне даты встречи, с кнопками «Перенести» и «Отменить».",
        toggle: "eve_reminder",
        texts: [{ key: "eve", placeholders: ["{дата}"] }],
      },
      {
        id: "closed",
        title: "Заявка закрыта",
        when: "Когда заявку закрыли как состоявшуюся.",
        texts: [{ key: "closed" }],
      },
      {
        id: "review",
        title: "Просьба об отзыве",
        when: "Сразу после закрытия состоявшейся заявки, один раз, с оценкой от 1 до 5.",
        toggle: "review_request",
        texts: [{ key: "review_invite", plain: true }],
      },
      {
        id: "lost",
        title: "Не договорились",
        when: "Когда заявку закрыли без встречи.",
        texts: [{ key: "lost" }],
      },
      {
        id: "rebook",
        title: "Повторить встречу",
        when: "Через 2 недели после встречи, если гость не оставил новую заявку. Не чаще раза в месяц.",
        toggle: "rebook_invite",
        texts: [{ key: "rebook", placeholders: ["{анкета}"] }],
        note: "На кнопке под сообщением бот пишет имя модели: «Повторить · Аня».",
      },
      {
        id: "repeat_auto",
        title: "Пора повторить (по ритму гостя)",
        when: "Постоянному гостю, когда прошло больше его обычного перерыва между встречами (после одной встречи через 30 дней). Не чаще раза в 3 недели и не раньше 3 недель после «Повторить встречу», после двух неоткрытых напоминаний бот замолкает до новой встречи. До 30 в день, днём. Кнопка «Не писать мне» в каждом сообщении. Без этого переключателя такие напоминания уходят, только когда вы жмёте кнопку в разделе «Возврат из базы».",
        toggle: "repeat_auto",
      },
      {
        id: "birthday",
        title: "День рождения гостя",
        when: "В день рождения, после 11:00, раз в год, если гость указал дату в «Моём профиле» или менеджер записал её в карточку. Ответственному менеджеру приходит задача поздравить лично.",
        toggle: "birthday_greeting",
      },
    ],
  },
  {
    id: "chat",
    title: "В переписке",
    hint: "Ответ бота, когда гость пишет сам.",
    icon: MessageSquareText,
    items: [
      {
        id: "offhours",
        title: "Вне рабочего времени",
        when: "Гость написал, когда менеджеры не работают. Часы работы задаются в «Клиенты» → «Настройки»; пока они не заданы, сообщение не уходит.",
        texts: [{ key: "offhours" }],
        note: "Этот текст получают гости на любом языке.",
      },
    ],
  },
  {
    id: "new",
    title: "Тем, кто ещё не оставил заявку",
    hint: "Тексты этих серий собираются сами: бот подставляет анкеты и город гостя. В каждом сообщении есть кнопка «Не присылать».",
    icon: UserRound,
    items: [
      {
        id: "welcome",
        title: "Знакомство с ботом",
        when: "Три сообщения за три дня тому, кто открыл бота: подборка анкет через час, как всё устроено через день, закрытый каталог на третий день.",
        toggle: "welcome_series",
      },
      {
        id: "followup",
        title: "Незаконченная заявка",
        when: "Через 2 часа, если гость открыл форму заявки и не отправил её. Не чаще раза в 2 недели.",
        toggle: "form_followup",
      },
      {
        id: "winback",
        title: "Возвращение",
        when: "Один раз тому, кто не заходил 2 недели, и только если с тех пор появилось 3 и больше новых анкет (в его городе, если он известен).",
        toggle: "winback",
      },
    ],
  },
  {
    id: "staff",
    title: "Менеджерам",
    hint: "Подсказки команде, клиенты их не видят.",
    icon: Users,
    items: [
      {
        id: "warm",
        title: "Гость смотрит анкеты прямо сейчас",
        when: "Новичок без заявки открыл приложение или анкеты: менеджер получает, что именно он смотрит. Не чаще раза в 20 часов на гостя.",
        toggle: "warm_signals",
      },
      {
        id: "return",
        title: "Клиент снова в приложении",
        when: "Гость, который уже заходил, открыл приложение повторно: менеджер видит, что он смотрит сейчас и к каким анкетам возвращается. Не чаще раза в 3 часа на гостя.",
        toggle: "return_signals",
      },
      {
        id: "vault-deleted",
        title: "Клиент удалил сообщение в личном чате",
        when: "Если менеджер подключил хранилище (Telegram Business), а клиент удалил своё сообщение, менеджер получает его текст. Копия остаётся в карточке клиента.",
        toggle: "vault_deleted_notice",
      },
      {
        id: "smart-tags",
        title: "Умные теги",
        when: "Каждые 5 минут бот сам ставит клиентам теги со знаком ✦: горячий, открывал заявку, выбирает, постоянный, вернуть, личный чат. Ручные теги не трогает.",
        toggle: "smart_tags",
      },
      {
        id: "digest",
        title: "Вечерняя сводка по новичкам",
        when: "В 19:00: сколько новых гостей пришло за день и кто из них ждёт сообщения менеджера.",
        toggle: "newcomer_digest",
      },
      {
        id: "fading",
        title: "Пора написать моделям",
        when: "По средам: модели, которые за 2 недели не ответили агенту, оставили гостей без ответа в чате или давно не обновляли анкету.",
        toggle: "fading_models",
      },
    ],
  },
  {
    id: "models",
    title: "Моделям",
    hint: "Сообщения тем, кто стоит за анкетой: самой модели или агентству, которое её разместило.",
    icon: BarChart3,
    items: [
      {
        id: "model_weekly",
        title: "Итоги недели для модели",
        when: "По понедельникам после 12:00: просмотры, избранное, заявки и чаты за неделю, место в городе и до двух советов (цена против похожих анкет города, календарь, фото, агент). Модель может отключить отчёт сама.",
        toggle: "model_weekly",
      },
    ],
  },
];

const BTN =
  "inline-flex items-center justify-center gap-1.5 min-h-10 px-3.5 rounded-full border border-line-strong text-[0.8125rem] text-ink-2 transition-colors hover:border-gold-line disabled:opacity-50";
const BTN_MAIN =
  "inline-flex items-center justify-center gap-1.5 min-h-10 px-4 rounded-full bg-brand text-paper text-[0.8125rem] font-medium disabled:opacity-50";

const onErr = (e: unknown) => toast.error(errorText(e));

function tomorrowLabel(): string {
  return formatDay(addDays(todayKey(), 1), "ru", true);
}

/** The text with its placeholders filled the way a guest would see it. */
function sample(text: string, hours: string): string {
  const vars: Record<string, string> = {
    дата: tomorrowLabel(),
    часы: hours || "",
    анкета: "Аня",
  };
  return text
    .replace(/\[([^[\]]*)\]/g, (_m, part: string) =>
      [...part.matchAll(/\{([^{}\s]+)\}/g)].some((m) => m[1] in vars && !vars[m[1]]) ? "" : part,
    )
    .replace(/\{([^{}\s]+)\}/g, (m, n: string) => (n in vars ? vars[n] : m))
    .replace(/[ \t]{2,}/g, " ")
    .replace(/ +([,.!?:;])/g, "$1")
    .trim();
}

function Switch({
  on,
  label,
  disabled,
  onChange,
}: {
  on: boolean;
  label: string;
  disabled?: boolean;
  onChange: (on: boolean) => void;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      aria-label={label}
      disabled={disabled}
      onClick={() => onChange(!on)}
      className={`relative shrink-0 w-12 h-7 rounded-full border transition-colors disabled:opacity-50 ${
        on ? "bg-brand border-brand" : "bg-paper-2 border-line-strong"
      }`}
    >
      <span
        className={`absolute top-0.5 left-0.5 w-5.5 h-5.5 rounded-full bg-paper shadow transition-transform ${
          on ? "translate-x-5" : ""
        }`}
        aria-hidden="true"
      />
    </button>
  );
}

/** Buttons that put a placeholder where the cursor is. */
function PlaceholderChips({
  names,
  target,
  onInsert,
}: {
  names: string[];
  target: React.RefObject<HTMLTextAreaElement | null>;
  onInsert: (next: string) => void;
}) {
  if (!names.length) return null;
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      <span className="text-[0.75rem] text-ink-muted">Вставить:</span>
      {names.map((n) => (
        <button
          key={n}
          type="button"
          className="h-8 px-2.5 rounded-full border border-gold-line bg-brand-tint text-brand-2 text-[0.75rem]"
          onClick={() => {
            const el = target.current;
            if (!el) return;
            const at = el.selectionStart ?? el.value.length;
            const end = el.selectionEnd ?? at;
            onInsert(el.value.slice(0, at) + n + el.value.slice(end));
            requestAnimationFrame(() => {
              el.focus();
              el.setSelectionRange(at + n.length, at + n.length);
            });
          }}
        >
          {n}
        </button>
      ))}
    </div>
  );
}

/** How the message looks in Telegram. */
function Bubble({ children, muted }: { children: ReactNode; muted?: boolean }) {
  return (
    <div
      className={`max-w-[34rem] px-3.5 py-2.5 rounded-2xl rounded-tl-md bg-paper-2 border border-line text-[0.875rem] leading-relaxed text-ink whitespace-pre-wrap break-words ${
        muted ? "opacity-50" : ""
      }`}
    >
      {children}
    </div>
  );
}

function TextEditor({
  spec,
  row,
  hours,
  off,
  save,
  saving,
}: {
  spec: Text;
  row: AdminAutoMessages["texts"][number];
  hours: string;
  off: boolean;
  save: (value: string) => Promise<unknown>;
  saving: boolean;
}) {
  const current = row.value || row.defaultText;
  const custom = !!row.value && row.value !== row.defaultText;
  const [draft, setDraft] = useState<string | null>(null);
  const ref = useRef<HTMLTextAreaElement>(null);
  const names = spec.placeholders ?? [];
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-2">
        {spec.label && (
          <span className="text-[0.8125rem] font-medium text-ink-2">{spec.label}</span>
        )}
        <span
          className={`text-[0.6875rem] px-2 py-0.5 rounded-full border ${
            custom ? "border-gold-line text-brand-2 bg-brand-tint" : "border-line text-ink-muted"
          }`}
        >
          {custom ? "Ваш текст" : "Стандартный текст"}
        </span>
      </div>
      {draft === null ? (
        <>
          <Bubble muted={off}>{sample(current, hours)}</Bubble>
          <div className="flex flex-wrap gap-2">
            <button type="button" className={BTN} onClick={() => setDraft(current)}>
              <Pencil size={14} aria-hidden="true" /> Изменить текст
            </button>
            {custom && (
              <button
                type="button"
                className={BTN}
                disabled={saving}
                onClick={() => void save("").then(() => toast.success("Вернули стандартный текст"))}
              >
                <RotateCcw size={14} aria-hidden="true" /> Вернуть стандартный
              </button>
            )}
          </div>
        </>
      ) : (
        <div className="space-y-2">
          <textarea
            ref={ref}
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            rows={Math.min(
              10,
              Math.max(3, Math.ceil(draft.length / 34) + draft.split("\n").length - 1),
            )}
            maxLength={1500}
            className={INPUT}
            autoFocus
          />
          <PlaceholderChips names={names} target={ref} onInsert={setDraft} />
          {names.length > 0 && (
            <p className="text-[0.75rem] text-ink-muted leading-relaxed">
              {names.includes("{часы}")
                ? "{часы} — часы работы из настроек. Часть в [квадратных скобках] пропадёт, если часы не заданы."
                : names.includes("{дата}")
                  ? "{дата} станет, например, «" + tomorrowLabel() + "»."
                  : "{анкета} — имя модели. Часть в [квадратных скобках] пропадёт, если анкеты уже нет в каталоге."}
            </p>
          )}
          {draft.trim() && (draft.trim() !== current || names.length > 0) && (
            <div className="space-y-1">
              <p className="text-[0.75rem] text-ink-muted">Так увидит гость:</p>
              <Bubble>{sample(draft, hours)}</Bubble>
            </div>
          )}
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              className={BTN_MAIN}
              disabled={saving || !draft.trim()}
              onClick={() =>
                void save(draft).then(() => {
                  setDraft(null);
                  toast.success("Текст сохранён, бот уже пишет так");
                })
              }
            >
              Сохранить
            </button>
            <button type="button" className={BTN} onClick={() => setDraft(null)}>
              Отмена
            </button>
            {draft.trim() !== row.defaultText && (
              <button type="button" className={BTN} onClick={() => setDraft(row.defaultText)}>
                <RotateCcw size={14} aria-hidden="true" /> Подставить стандартный
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

function MessageCard({
  item,
  data,
  saving,
  onSave,
}: {
  item: Item;
  data: AdminAutoMessages;
  saving: boolean;
  onSave: (
    change: { text: EditableTextKey; value: string } | { toggle: ToggleKey; enabled: boolean },
  ) => Promise<unknown>;
}) {
  const on = item.toggle
    ? (data.toggles.find((t) => t.key === item.toggle)?.enabled ?? true)
    : true;
  return (
    <article className={`${CARD} p-4 space-y-3`}>
      <div className="flex items-start gap-3">
        <div className="min-w-0 flex-1">
          <h3 className="text-[0.9375rem] font-medium text-ink leading-snug">{item.title}</h3>
          <p className="mt-1 flex gap-1.5 text-[0.8125rem] leading-relaxed text-ink-muted">
            <Clock size={14} className="mt-0.5 shrink-0" aria-hidden="true" />
            <span>{item.when}</span>
          </p>
        </div>
        {item.toggle && (
          <div className="flex flex-col items-center gap-1">
            <Switch
              on={on}
              label={`${item.title}: ${on ? "включено" : "выключено"}`}
              disabled={saving}
              onChange={(enabled) =>
                void onSave({ toggle: item.toggle!, enabled }).then(() =>
                  toast.success(`${item.title}: ${enabled ? "включено" : "выключено"}`),
                )
              }
            />
            <span className={`text-[0.6875rem] ${on ? "text-brand-2" : "text-ink-muted"}`}>
              {on ? "Вкл" : "Выкл"}
            </span>
          </div>
        )}
      </div>
      {!on && (
        <p className="text-[0.8125rem] text-amber-300">
          Выключено: это сообщение сейчас никому не уходит.
        </p>
      )}
      {item.texts?.map((spec) => {
        const row = data.texts.find((t) => t.key === spec.key);
        if (!row) return null;
        return (
          <TextEditor
            key={spec.key}
            spec={spec}
            row={row}
            hours={data.hours}
            off={!on}
            saving={saving}
            save={(value) => onSave({ text: spec.key, value })}
          />
        );
      })}
      {item.note && <p className="text-[0.75rem] text-ink-muted leading-relaxed">{item.note}</p>}
    </article>
  );
}

export function AutoMessagesPanel() {
  const qc = useQueryClient();
  const q = useQuery({
    queryKey: ["admin-auto-messages"],
    queryFn: () => adminAutoMessages({ data: { initData: getInitData() } }),
  });
  const save = useMutation({
    mutationFn: (
      change: { text: EditableTextKey; value: string } | { toggle: ToggleKey; enabled: boolean },
    ) => adminSaveAutoMessage({ data: { initData: getInitData(), change } }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["admin-auto-messages"] }),
    onError: onErr,
  });
  const data = q.data;
  const offCount = data?.toggles.filter((t) => !t.enabled).length ?? 0;
  const customCount = data?.texts.filter((t) => t.value && t.value !== t.defaultText).length ?? 0;

  return (
    <div className="space-y-8">
      <nav className="flex flex-wrap gap-2" aria-label="Разделы">
        {[
          ...GROUPS.map((g) => ({ id: g.id, title: g.title })),
          { id: "phrases", title: "Быстрые ответы" },
        ].map((g) => (
          <a
            key={g.id}
            href={`#auto-${g.id}`}
            className="h-9 px-3.5 inline-flex items-center rounded-full border border-line text-[0.8125rem] text-ink-2 hover:border-gold-line"
          >
            {g.title}
          </a>
        ))}
      </nav>
      {q.isLoading && <p className="text-ink-muted text-sm">Загрузка…</p>}
      {q.isError && <p className="text-rose-300 text-sm">{errorText(q.error)}</p>}
      {data && (
        <p className="text-[0.8125rem] text-ink-muted leading-relaxed">
          Здесь всё, что бот пишет сам. Тексты на русском; гости на английском и арабском получают
          стандартный перевод.{" "}
          {offCount || customCount
            ? `Сейчас: ${[
                offCount ? `выключено ${offCount}` : "",
                customCount ? `своих текстов ${customCount}` : "",
              ]
                .filter(Boolean)
                .join(", ")}.`
            : "Сейчас всё включено и тексты стандартные."}
        </p>
      )}
      {data &&
        GROUPS.map((g) => (
          <section key={g.id} id={`auto-${g.id}`} className="space-y-3 scroll-mt-20">
            <header className="flex items-start gap-2.5">
              <g.icon size={18} className="mt-1 shrink-0 text-brand" aria-hidden="true" />
              <div>
                <h2 className="font-serif text-xl text-ink leading-tight">{g.title}</h2>
                <p className="mt-1 text-[0.8125rem] text-ink-muted leading-relaxed">{g.hint}</p>
              </div>
            </header>
            {g.items.map((item) => (
              <MessageCard
                key={item.id}
                item={item}
                data={data}
                saving={save.isPending}
                onSave={(c) => save.mutateAsync(c)}
              />
            ))}
          </section>
        ))}
      <QuickPhrases />
    </div>
  );
}

/**
 * The manager's one-tap phrases: in a client's chat, in a request card and
 * under every guest message in the bot. Edited in place, with the result a
 * client would get shown under each one.
 */
function QuickPhrases() {
  const qc = useQueryClient();
  const { brand } = useI18n();
  const list = useQuery({
    queryKey: ["crm-templates"],
    queryFn: () => crmTemplates({ data: { initData: getInitData() } }),
    staleTime: 5 * 60_000,
  });
  const save = useMutation({
    mutationFn: (templates: string[]) =>
      crmSetTemplates({ data: { initData: getInitData(), templates } }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["crm-templates"] }),
    onError: onErr,
  });
  const [editing, setEditing] = useState<number | "new" | null>(null);
  const [draft, setDraft] = useState("");
  const [confirmReset, setConfirmReset] = useState(false);
  const ref = useRef<HTMLTextAreaElement>(null);
  if (list.isError) return null; // no «Заявки» right: the phrases are not theirs
  const items = list.data ?? [];
  const ctx = {
    name: "Илья",
    profile: "Аня",
    city: "Москва",
    date: tomorrowLabel(),
    price: "от 30 000 ₽",
    brand: plainBrandName(brand.name),
  };
  const put = (next: string[], done?: string) =>
    save.mutateAsync(next).then(() => done && toast.success(done));
  const move = (i: number, d: -1 | 1) => {
    const next = [...items];
    [next[i], next[i + d]] = [next[i + d], next[i]];
    void put(next);
  };
  const isDefault =
    items.length === DEFAULT_REPLY_TEMPLATES.length &&
    items.every((t, i) => t === DEFAULT_REPLY_TEMPLATES[i]);

  const editor = (onSave: () => void) => (
    <div className="space-y-2">
      <textarea
        ref={ref}
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        rows={3}
        maxLength={1000}
        placeholder="Например: Здравствуйте[, {имя}]! Модель свободна, подтвердите, пожалуйста, время."
        className={INPUT}
        autoFocus
      />
      <PlaceholderChips names={REPLY_PLACEHOLDERS} target={ref} onInsert={setDraft} />
      {draft.trim() && (
        <div className="space-y-1">
          <p className="text-[0.75rem] text-ink-muted">Клиент получит, например:</p>
          <Bubble>{fillTemplate(draft, ctx)}</Bubble>
        </div>
      )}
      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          className={BTN_MAIN}
          disabled={save.isPending || !draft.trim()}
          onClick={onSave}
        >
          Сохранить
        </button>
        <button type="button" className={BTN} onClick={() => setEditing(null)}>
          Отмена
        </button>
      </div>
    </div>
  );

  return (
    <section id="auto-phrases" className="space-y-3 scroll-mt-20">
      <header className="flex items-start gap-2.5">
        <Zap size={18} className="mt-1 shrink-0 text-brand" aria-hidden="true" />
        <div>
          <h2 className="font-serif text-xl text-ink leading-tight">Быстрые ответы менеджера</h2>
          <p className="mt-1 text-[0.8125rem] text-ink-muted leading-relaxed">
            Готовые фразы, которые менеджер отправляет одним нажатием: в карточке заявки, в
            переписке и под сообщением гостя в боте. Данные клиента подставляются сами:{" "}
            {REPLY_PLACEHOLDERS.join(" ")}. Часть в [квадратных скобках] пропадёт, если данных нет.
          </p>
        </div>
      </header>
      {list.isLoading && <p className="text-ink-muted text-sm">Загрузка…</p>}
      <ol className="space-y-2">
        {items.map((t, i) => (
          <li key={`${i}:${t}`} className={`${CARD} p-3.5`}>
            {editing === i ? (
              editor(
                () =>
                  void put(
                    items.map((x, j) => (j === i ? draft.trim() : x)),
                    "Фраза сохранена",
                  ).then(() => setEditing(null)),
              )
            ) : (
              <div className="flex items-start gap-2">
                <span className="mt-0.5 w-6 shrink-0 text-[0.8125rem] font-medium text-brand">
                  {i + 1}.
                </span>
                <button
                  type="button"
                  className="min-w-0 flex-1 text-left space-y-1"
                  onClick={() => {
                    setDraft(t);
                    setEditing(i);
                  }}
                >
                  <span className="block text-[0.875rem] text-ink leading-relaxed whitespace-pre-wrap break-words">
                    {fillTemplate(t, ctx)}
                  </span>
                  {t !== fillTemplate(t, ctx) && (
                    <span className="block text-[0.75rem] text-ink-muted break-words">
                      Шаблон: {t}
                    </span>
                  )}
                </button>
                <div className="flex shrink-0 flex-col sm:flex-row">
                  <IconBtn
                    label="Выше"
                    disabled={i === 0 || save.isPending}
                    onClick={() => move(i, -1)}
                  >
                    <ArrowUp size={15} />
                  </IconBtn>
                  <IconBtn
                    label="Ниже"
                    disabled={i === items.length - 1 || save.isPending}
                    onClick={() => move(i, 1)}
                  >
                    <ArrowDown size={15} />
                  </IconBtn>
                  <IconBtn
                    label="Изменить"
                    onClick={() => {
                      setDraft(t);
                      setEditing(i);
                    }}
                  >
                    <Pencil size={15} />
                  </IconBtn>
                  <IconBtn
                    label="Удалить"
                    danger
                    disabled={save.isPending}
                    onClick={() =>
                      void put(items.filter((_, j) => j !== i)).then(() =>
                        toast("Фраза удалена", {
                          action: { label: "Вернуть", onClick: () => void put(items) },
                        }),
                      )
                    }
                  >
                    <Trash2 size={15} />
                  </IconBtn>
                </div>
              </div>
            )}
          </li>
        ))}
      </ol>
      {editing === "new" ? (
        <div className={`${CARD} p-3.5`}>
          {editor(
            () =>
              void put([...items, draft.trim()], "Фраза добавлена").then(() => setEditing(null)),
          )}
        </div>
      ) : (
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            className={BTN_MAIN}
            disabled={items.length >= 50}
            onClick={() => {
              setDraft("");
              setEditing("new");
            }}
          >
            <Plus size={15} aria-hidden="true" /> Добавить фразу
          </button>
          {!isDefault && (
            <button
              type="button"
              className={BTN}
              disabled={save.isPending}
              onClick={() => {
                if (!confirmReset) {
                  setConfirmReset(true);
                  return;
                }
                setConfirmReset(false);
                void put([...DEFAULT_REPLY_TEMPLATES], "Вернули стандартные фразы");
              }}
              onBlur={() => setConfirmReset(false)}
            >
              <RotateCcw size={15} aria-hidden="true" />
              {confirmReset ? "Точно заменить все? Нажмите ещё раз" : "Вернуть стандартные фразы"}
            </button>
          )}
        </div>
      )}
    </section>
  );
}

function IconBtn({
  label,
  danger,
  disabled,
  onClick,
  children,
}: {
  label: string;
  danger?: boolean;
  disabled?: boolean;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      disabled={disabled}
      onClick={onClick}
      className={`w-9 h-9 grid place-items-center rounded-full transition-colors disabled:opacity-30 ${
        danger ? "text-rose-300 hover:bg-rose-400/10" : "text-ink-muted hover:bg-paper-2"
      }`}
    >
      {children}
    </button>
  );
}
