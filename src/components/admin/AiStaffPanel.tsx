import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { Bot, Check, Loader2, Rocket, Sparkles } from "lucide-react";
import { toast } from "@/lib/toast";
import { adminAiStaff, adminAiStaffSave, adminAiStaffTest } from "@/lib/ai-staff-admin.server";
import { getInitData, haptic } from "@/lib/telegram";
import { errorText } from "@/lib/error-text";
import { Badge, CARD, Field, INPUT, Section } from "./ui";

// «🤖 ИИ-сотрудник» in the Mini App admin: the same settings as the bot screen
// («⚙️ Настройки → 🤖 ИИ-сотрудник»), the models' state, today's work and a test
// post. Values are the plain `settings` keys (src/server/ai-staff/settings.ts).

const K = {
  enabled: "ai_staff_enabled",
  provider: "ai_staff_provider",
  gemini: "ai_staff_gemini_models",
  groq: "ai_staff_groq_models",
  claude: "ai_staff_claude_model",
  daily: "ai_staff_daily_calls",
  name: "ai_staff_name",
  tone: "ai_staff_tone",
  rules: "ai_staff_rules",
  emoji: "ai_staff_emoji",
  address: "ai_staff_address",
  signature: "ai_staff_signature",
  postTimes: "ai_staff_post_times",
  payDetails: "ai_staff_pay_details",
  payPurpose: "ai_staff_pay_purpose",
  deposit: "ai_staff_deposit_percent",
  guestHours: "ai_staff_guest_hours",
  reportTime: "ai_staff_report_time",
} as const;

const ROLES: { key: string; label: string; hint: string; modes: string[] }[] = [
  {
    key: "ai_staff_mode_content",
    label: "📣 Контент",
    hint: "Посты в канал по расписанию: черновик вам на одобрение или публикация сама.",
    modes: ["off", "draft", "auto"],
  },
  {
    key: "ai_staff_mode_reception",
    label: "💬 Приёмная",
    hint: "Отвечает гостям, выясняет детали и оформляет заявку.",
    modes: ["off", "draft", "auto"],
  },
  {
    key: "ai_staff_mode_cashier",
    label: "💳 Касса",
    hint: "Сумма по цене анкеты, предоплата и реквизиты. Оплату подтверждает человек.",
    modes: ["off", "draft", "auto"],
  },
  {
    key: "ai_staff_mode_crm",
    label: "🗂 CRM",
    hint: "Теги, пожелания и события в карточке клиента.",
    modes: ["off", "auto"],
  },
  {
    key: "ai_staff_mode_duty",
    label: "🛎 Дежурный",
    hint: "Напоминает замолчавшим гостям, торопит заявки, присылает отчёт.",
    modes: ["off", "auto"],
  },
];
const MODE_LABEL: Record<string, string> = {
  off: "Выкл",
  draft: "Черновик",
  auto: "Автопилот",
};
const DEFAULT_MODE: Record<string, string> = { ai_staff_mode_content: "draft" };

const PROVIDERS = [
  ["auto", "Авто (бесплатные)"],
  ["gemini", "Google Gemini"],
  ["groq", "Groq · Llama"],
  ["openrouter", "OpenRouter"],
  ["claude", "Claude (платно)"],
] as const;
const TONES = [
  ["reserved", "Сдержанный"],
  ["warm", "Тёплый"],
  ["business", "Деловой"],
] as const;

function minutes(ms: number): string {
  const m = Math.ceil(ms / 60_000);
  return m >= 60 ? `${Math.ceil(m / 60)} ч` : `${m} мин`;
}

/** Telegram caption HTML as plain blocks for the test preview. */
function PostPreview({ html }: { html: string }) {
  const blocks = html.split(/(<blockquote>[\s\S]*?<\/blockquote>)/).filter(Boolean);
  const inline = (s: string, k: string): ReactNode[] =>
    s.split(/(<\/?[biu]>)/).reduce<{ out: ReactNode[]; b: boolean; i: boolean; u: boolean }>(
      (acc, chunk, n) => {
        if (/^<\/?[biu]>$/.test(chunk)) {
          const on = !chunk.startsWith("</");
          const tag = chunk.replace(/[</>]/g, "") as "b" | "i" | "u";
          acc[tag] = on;
          return acc;
        }
        const text = chunk.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");
        if (text)
          acc.out.push(
            <span
              key={`${k}${n}`}
              className={`${acc.b ? "font-semibold" : ""} ${acc.i ? "italic" : ""} ${acc.u ? "underline" : ""}`}
            >
              {text}
            </span>,
          );
        return acc;
      },
      { out: [], b: false, i: false, u: false },
    ).out;
  return (
    <div className="whitespace-pre-line rounded-xl bg-paper-2 p-3 text-[0.9rem] leading-relaxed text-ink">
      {blocks.map((b, i) => {
        const q = b.match(/^<blockquote>([\s\S]*)<\/blockquote>$/);
        return q ? (
          <blockquote key={i} className="my-1 border-l-2 border-gold/70 pl-3">
            {inline(q[1], `q${i}`)}
          </blockquote>
        ) : (
          <span key={i}>{inline(i > 0 ? b.replace(/^\n/, "") : b, `t${i}`)}</span>
        );
      })}
    </div>
  );
}

export function AiStaffPanel() {
  const qc = useQueryClient();
  const q = useQuery({
    queryKey: ["admin-ai-staff"],
    queryFn: () => adminAiStaff({ data: { initData: getInitData() } }),
    staleTime: 15_000,
  });
  const [draft, setDraft] = useState<Record<string, string>>({});
  useEffect(() => {
    if (q.data) setDraft(q.data.values);
  }, [q.data]);
  const v = (k: string, def = "") => draft[k] ?? def;
  const set = (k: string, value: string) => setDraft((d) => ({ ...d, [k]: value }));
  const dirty = useMemo(
    () => !!q.data && Object.keys(draft).some((k) => (q.data.values[k] ?? "") !== draft[k]),
    [draft, q.data],
  );

  const save = useMutation({
    mutationFn: (values: Record<string, string>) =>
      adminAiStaffSave({ data: { initData: getInitData(), values } }),
    onSuccess: (r) => {
      haptic.success();
      toast.success(r.changed ? `Сохранено: ${r.changed}` : "Изменений нет");
      void qc.invalidateQueries({ queryKey: ["admin-ai-staff"] });
    },
    onError: (e: unknown) => toast.error(errorText(e)),
  });
  const test = useMutation({
    mutationFn: () => adminAiStaffTest({ data: { initData: getInitData() } }),
    onSettled: () => void qc.invalidateQueries({ queryKey: ["admin-ai-staff"] }),
    onError: (e: unknown) => toast.error(errorText(e)),
  });

  if (q.isLoading) return <p className="text-sm text-ink-muted">Загрузка…</p>;
  if (!q.data) return <p className="text-sm text-ink-muted">Не удалось загрузить настройки.</p>;
  const d = q.data;
  const enabled = v(K.enabled, "1") !== "0";
  const autonomy = () => {
    const all: Record<string, string> = { ...draft, [K.enabled]: "1" };
    for (const r of ROLES) all[r.key] = "auto";
    setDraft(all);
    save.mutate(all);
  };

  return (
    <div className="space-y-5">
      <Section
        title="🤖 ИИ-сотрудник"
        hint="Администратор, контент-менеджер, консьерж и кассир в одном лице. Те же настройки есть в боте: «⚙️ Настройки → 🤖 ИИ-сотрудник»."
        actions={
          <>
            <button
              type="button"
              className="btn-secondary btn-compact"
              onClick={() => set(K.enabled, enabled ? "0" : "1")}
            >
              {enabled ? "⏻ Выключить" : "⏻ Включить"}
            </button>
            <button type="button" className="btn-primary btn-compact" onClick={autonomy}>
              <Rocket className="h-4 w-4" aria-hidden="true" /> Полная автономия
            </button>
          </>
        }
      >
        <div className="grid gap-3 sm:grid-cols-2">
          <div className={`${CARD} p-3`}>
            <p className="mb-2 text-[0.8125rem] font-medium text-ink-2">Модели</p>
            <ul className="space-y-1 text-sm">
              {d.providers.map((p) => (
                <li key={p.id} className="flex items-center justify-between gap-2">
                  <span>
                    {p.label}
                    {p.paid ? " (платно)" : ""}
                  </span>
                  {!p.ready ? (
                    <Badge>нет ключа</Badge>
                  ) : p.pausedMs ? (
                    <Badge tone="warn">пауза {minutes(p.pausedMs)}</Badge>
                  ) : (
                    <Badge tone="ok">готова</Badge>
                  )}
                </li>
              ))}
            </ul>
            {!d.providers.some((p) => p.ready && !p.paid) && (
              <p className="mt-2 text-xs text-ink-muted">
                Добавьте в Railway бесплатный ключ GEMINI_API_KEY или GROQ_API_KEY.
              </p>
            )}
          </div>
          <div className={`${CARD} p-3`}>
            <p className="mb-2 text-[0.8125rem] font-medium text-ink-2">Сегодня</p>
            <p className="text-sm">
              Запросов к ИИ: <b>{d.today.total}</b>
              {d.today.failed ? `, неудачных ${d.today.failed}` : ""}
            </p>
            <button
              type="button"
              className="btn-secondary mt-3 w-full"
              disabled={test.isPending}
              onClick={() => test.mutate()}
            >
              {test.isPending ? (
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
              ) : (
                <Sparkles className="h-4 w-4" aria-hidden="true" />
              )}{" "}
              Проверить: написать пост
            </button>
          </div>
        </div>
        {test.data && (
          <div className="mt-3 space-y-2">
            {test.data.ok ? (
              <>
                <p className="text-xs text-ink-muted">
                  ✅ Ответила {test.data.provider} · {test.data.model}. Так выглядит пост:
                </p>
                <PostPreview html={test.data.caption} />
              </>
            ) : (
              <p className="rounded-xl bg-paper-2 p-3 text-sm text-amber-300">
                {test.data.message.replace(/<[^>]*>/g, "")}
              </p>
            )}
          </div>
        )}
        <Field label="Мозг" className="mt-4">
          <select
            className={INPUT}
            value={v(K.provider, "auto")}
            onChange={(e) => set(K.provider, e.target.value)}
          >
            {PROVIDERS.map(([id, label]) => (
              <option key={id} value={id}>
                {label}
              </option>
            ))}
          </select>
        </Field>
      </Section>

      <Section title="Роли" hint="Выкл · Черновик (вы подтверждаете) · Автопилот (сам).">
        <div className="space-y-3">
          {ROLES.map((r) => (
            <div key={r.key} className="flex flex-wrap items-center justify-between gap-2">
              <div className="min-w-0">
                <p className="text-sm font-medium text-ink">{r.label}</p>
                <p className="text-xs text-ink-muted">{r.hint}</p>
              </div>
              <div className="flex gap-1">
                {r.modes.map((m) => {
                  const on = v(r.key, DEFAULT_MODE[r.key] ?? "off") === m;
                  return (
                    <button
                      key={m}
                      type="button"
                      onClick={() => set(r.key, m)}
                      className={`rounded-lg border px-2.5 py-1 text-xs ${
                        on
                          ? "border-gold-line bg-brand-tint text-brand-2"
                          : "border-line text-ink-muted"
                      }`}
                    >
                      {on && <Check className="mr-1 inline h-3 w-3" aria-hidden="true" />}
                      {MODE_LABEL[m]}
                    </button>
                  );
                })}
              </div>
            </div>
          ))}
        </div>
      </Section>

      <Section title="Голос" hint="Как ИИ пишет гостям и в канал.">
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Имя">
            <input
              className={INPUT}
              value={v(K.name)}
              placeholder="Ева"
              onChange={(e) => set(K.name, e.target.value)}
            />
          </Field>
          <Field label="Тон">
            <select
              className={INPUT}
              value={v(K.tone, "reserved")}
              onChange={(e) => set(K.tone, e.target.value)}
            >
              {TONES.map(([id, label]) => (
                <option key={id} value={id}>
                  {label}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Обращение">
            <select
              className={INPUT}
              value={v(K.address, "ty")}
              onChange={(e) => set(K.address, e.target.value)}
            >
              <option value="ty">на «ты»</option>
              <option value="vy">на «вы»</option>
            </select>
          </Field>
          <Field label="Эмодзи">
            <select
              className={INPUT}
              value={v(K.emoji, "1")}
              onChange={(e) => set(K.emoji, e.target.value)}
            >
              <option value="1">да</option>
              <option value="0">нет</option>
            </select>
          </Field>
        </div>
        <Field
          label="Правила (важнее стиля)"
          className="mt-3"
          hint="Что всегда говорить, чего избегать, особые условия."
        >
          <textarea
            className={`${INPUT} min-h-24`}
            value={v(K.rules)}
            onChange={(e) => set(K.rules, e.target.value)}
          />
        </Field>
      </Section>

      <Section title="Посты в канал">
        <div className="grid gap-3 sm:grid-cols-2">
          <Field
            label="Время постов (МСК)"
            hint="Между постами минимум 2 часа, включая полночь. Пусто — 01:00, 13:00, 19:00, 22:30; «0» — не публиковать."
          >
            <input
              className={INPUT}
              value={v(K.postTimes)}
              placeholder="13:00, 22:30"
              onChange={(e) => set(K.postTimes, e.target.value)}
            />
          </Field>
          <Field label="Подпись под постами" hint="Пусто — «название · 18+».">
            <input
              className={INPUT}
              value={v(K.signature)}
              onChange={(e) => set(K.signature, e.target.value)}
            />
          </Field>
        </div>
      </Section>

      {d.owner && (
        <Section
          title="Касса"
          hint="QR-код для оплаты загружается в боте: «✍️ Имя, правила… → Касса: реквизиты» — пришлите фото QR."
        >
          <p className="mb-3 text-sm">
            QR-код: {d.qrLoaded ? <Badge tone="ok">загружен</Badge> : <Badge>нет</Badge>}
          </p>
          <Field
            label="Реквизиты и условия"
            hint="{сумма}, {предоплата}, {назначение} подставятся сами."
          >
            <textarea
              className={`${INPUT} min-h-24`}
              value={v(K.payDetails)}
              onChange={(e) => set(K.payDetails, e.target.value)}
            />
          </Field>
          <div className="mt-3 grid gap-3 sm:grid-cols-2">
            <Field
              label="Назначение платежа"
              hint="Гость скопирует одним нажатием; в банковском QR подставится само."
            >
              <input
                className={INPUT}
                value={v(K.payPurpose)}
                onChange={(e) => set(K.payPurpose, e.target.value)}
              />
            </Field>
            <Field label="Предоплата, %" hint="Пусто — вся сумма.">
              <input
                className={INPUT}
                inputMode="numeric"
                value={v(K.deposit)}
                onChange={(e) => set(K.deposit, e.target.value)}
              />
            </Field>
          </div>
        </Section>
      )}

      <Section title="Дежурный и модели">
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Когда писать гостям (МСК)" hint="Например «18-05». Пусто — круглосуточно.">
            <input
              className={INPUT}
              value={v(K.guestHours)}
              onChange={(e) => set(K.guestHours, e.target.value)}
            />
          </Field>
          <Field label="Время отчёта (МСК)" hint="Пусто — 18:00; «0» — без отчёта.">
            <input
              className={INPUT}
              value={v(K.reportTime)}
              onChange={(e) => set(K.reportTime, e.target.value)}
            />
          </Field>
          <Field label="Лимит запросов в день" hint="Пусто — 500; 0 — без лимита.">
            <input
              className={INPUT}
              inputMode="numeric"
              value={v(K.daily)}
              onChange={(e) => set(K.daily, e.target.value)}
            />
          </Field>
          <Field label="Модели Gemini" hint="Через запятую. Пусто — по умолчанию.">
            <input
              className={INPUT}
              value={v(K.gemini)}
              onChange={(e) => set(K.gemini, e.target.value)}
            />
          </Field>
          <Field label="Модели Groq">
            <input
              className={INPUT}
              value={v(K.groq)}
              onChange={(e) => set(K.groq, e.target.value)}
            />
          </Field>
          <Field label="Модель Claude">
            <input
              className={INPUT}
              value={v(K.claude)}
              onChange={(e) => set(K.claude, e.target.value)}
            />
          </Field>
        </div>
      </Section>

      {d.recent.length > 0 && (
        <Section
          title="Последние действия"
          hint="Каждый запрос к модели: что делал, кто ответил, сколько длилось."
        >
          <ul className="space-y-1 text-xs">
            {d.recent.map((a, i) => (
              <li
                key={i}
                className="flex flex-wrap justify-between gap-2 border-b border-line py-1"
              >
                <span>
                  {a.ok ? "✅" : "⚠️"}{" "}
                  {new Date(a.at).toLocaleTimeString("ru-RU", {
                    hour: "2-digit",
                    minute: "2-digit",
                  })}{" "}
                  · {a.task} · {a.provider} {a.model}
                </span>
                <span className="text-ink-muted">
                  {(a.ms / 1000).toFixed(1)} с{a.error ? ` · ${a.error}` : ""}
                </span>
              </li>
            ))}
          </ul>
        </Section>
      )}

      <div className="sticky bottom-3 z-10">
        <button
          type="button"
          className="btn-primary w-full"
          disabled={!dirty || save.isPending}
          onClick={() => save.mutate(draft)}
        >
          {save.isPending ? (
            <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
          ) : (
            <Bot className="h-4 w-4" aria-hidden="true" />
          )}{" "}
          {dirty ? "Сохранить" : "Сохранено"}
        </button>
      </div>
    </div>
  );
}
