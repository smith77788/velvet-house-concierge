import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CalendarClock, Check, Languages, LockKeyhole, MapPin, ShieldCheck } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import {
  intentCapsuleAddField,
  intentCapsuleCreate,
  intentCapsuleGet,
  intentCapsuleGrantConsent,
  intentCapsuleWithdrawConsent,
} from "@/lib/intent-capsule.server";
import { CITIES, cityName, LANGUAGES } from "@/lib/cities";
import { useI18n } from "@/lib/i18n";
import { getTelegramUser, haptic, isTelegram, waitForInitData } from "@/lib/telegram";

const STORAGE_KEY = "vh:intent-capsule-id";

const COPY = {
  ru: {
    eyebrow: "Личный бриф",
    title: "Соберите приватный запрос",
    description:
      "Сохраните город и язык один раз — консьерж увидит только то, что вы разрешили, и сможет быстрее подготовить подходящие варианты.",
    enable: "Включить приватный бриф",
    enabling: "Включаем…",
    active: "Приватный бриф активен",
    expires: "Действует до",
    consent:
      "Данные хранятся ограниченное время и доступны только вам и менеджеру с доступом к заявкам.",
    configure: "Настроить",
    collapse: "Свернуть",
    city: "Город",
    language: "Язык",
    add: "Добавить",
    added: "Сохранено",
    empty: "Добавьте первые предпочтения — их можно отозвать в любой момент.",
    retry: "Попробовать снова",
    unavailable: "Сервис временно недоступен. Попробуйте позже.",
    consentRequired: "Чтобы продолжить, подтвердите приватное хранение запроса.",
    authRequired: "Откройте приложение внутри Telegram и попробуйте снова.",
    disable: "Отключить и забыть",
  },
  en: {
    eyebrow: "Private brief",
    title: "Build your private request",
    description:
      "Save a city and language once. The concierge sees only what you allow and can prepare relevant options faster.",
    enable: "Enable private brief",
    enabling: "Enabling…",
    active: "Private brief is active",
    expires: "Active until",
    consent:
      "Your data is stored for a limited time and is visible only to you and an authorised manager.",
    configure: "Configure",
    collapse: "Collapse",
    city: "City",
    language: "Language",
    add: "Add",
    added: "Saved",
    empty: "Add your first preferences — you can revoke them at any time.",
    retry: "Try again",
    unavailable: "The service is temporarily unavailable. Please try later.",
    consentRequired: "Confirm private storage to continue.",
    authRequired: "Open the app inside Telegram and try again.",
    disable: "Disable and forget",
  },
  ar: {
    eyebrow: "موجز خاص",
    title: "أنشئ طلبك الخاص",
    description:
      "احفظ المدينة واللغة مرة واحدة. يرى الكونسيرج ما تسمح به فقط ويمكنه إعداد الخيارات المناسبة أسرع.",
    enable: "تفعيل الموجز الخاص",
    enabling: "جارٍ التفعيل…",
    active: "الموجز الخاص مفعّل",
    expires: "متاح حتى",
    consent: "تُحفظ بياناتك لفترة محدودة ولا يراها إلا أنت ومدير مخوّل.",
    configure: "إعداد",
    collapse: "طيّ",
    city: "المدينة",
    language: "اللغة",
    add: "إضافة",
    added: "تم الحفظ",
    empty: "أضف تفضيلاتك الأولى — يمكنك سحبها في أي وقت.",
    retry: "حاول مرة أخرى",
    unavailable: "الخدمة غير متاحة مؤقتًا. حاول لاحقًا.",
    consentRequired: "أكد التخزين الخاص للمتابعة.",
    authRequired: "افتح التطبيق داخل Telegram وحاول مرة أخرى.",
    disable: "إيقاف وحذف الذاكرة",
  },
} as const;

type FieldKind = "city" | "language";

function storedCapsuleId(): string | null {
  if (typeof window === "undefined") return null;
  try {
    const value = window.localStorage.getItem(STORAGE_KEY);
    return value && /^intent-[A-Za-z0-9][A-Za-z0-9._:-]{7,127}$/.test(value) ? value : null;
  } catch {
    return null;
  }
}

function saveCapsuleId(id: string | null): void {
  if (typeof window === "undefined") return;
  try {
    if (id) window.localStorage.setItem(STORAGE_KEY, id);
    else window.localStorage.removeItem(STORAGE_KEY);
  } catch {
    /* private mode */
  }
}

function operationKey(kind: FieldKind): string {
  const suffix = globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random()}`;
  return `ui-${kind}-${suffix}`;
}

function fieldValue(projection: { fields: Array<{ value: { kind: string } }> }, kind: FieldKind) {
  return projection.fields.find((field) => field.value.kind === kind);
}

function fieldLabel(
  value:
    | { kind: "city"; citySlug: string }
    | { kind: "language"; language: string }
    | { kind: "date_window"; from: string; to: string }
    | { kind: "duration"; value: string }
    | { kind: "locale"; locale: string },
  locale: "ru" | "en" | "ar",
): string {
  if (value.kind === "city") return cityName(value.citySlug, locale);
  if (value.kind === "language") return value.language;
  if (value.kind === "date_window") return `${value.from} → ${value.to}`;
  if (value.kind === "duration") return value.value;
  return value.locale;
}

function capsuleErrorMessage(reason: unknown, copy: (typeof COPY)[keyof typeof COPY]): string {
  const code = reason instanceof Error ? reason.message : "";
  if (code === "AUTH_REQUIRED") return copy.authRequired;
  if (code === "CONSENT_REQUIRED") return copy.consentRequired;
  return copy.unavailable;
}

export function IntentCapsuleOnboarding({
  onCityReady,
}: {
  /** Project the already-consented brief into the current matching flow. */
  onCityReady?: (citySlug: string) => void;
} = {}) {
  const { locale } = useI18n();
  const copy = COPY[locale === "ru" || locale === "ar" ? locale : "en"];
  const queryClient = useQueryClient();
  const [ready, setReady] = useState(false);
  const [signedIn, setSignedIn] = useState(false);
  const [capsuleId, setCapsuleId] = useState<string | null>(null);
  const [city, setCity] = useState(CITIES[0]?.slug ?? "dubai");
  const [language, setLanguage] = useState<string>(LANGUAGES[0]);
  const [error, setError] = useState<string | null>(null);
  const [expanded, setExpanded] = useState(false);

  useEffect(() => {
    if (!isTelegram()) return;
    setSignedIn(!!getTelegramUser());
    setCapsuleId(storedCapsuleId());
    setReady(true);
  }, []);

  const capsule = useQuery({
    queryKey: ["intent-capsule", capsuleId],
    enabled: ready && signedIn && !!capsuleId,
    queryFn: async () =>
      intentCapsuleGet({ data: { initData: await waitForInitData(), capsuleId: capsuleId! } }),
  });

  useEffect(() => {
    if (
      capsule.data?.ok === false &&
      (capsule.data.reason === "NOT_FOUND" || capsule.data.reason === "CONSENT_REQUIRED")
    ) {
      saveCapsuleId(null);
      setCapsuleId(null);
    }
    if (
      capsule.data?.ok === false &&
      capsule.data.reason !== "NOT_FOUND" &&
      capsule.data.reason !== "CONSENT_REQUIRED"
    ) {
      setError(copy.unavailable);
    }
  }, [capsule.data, copy.unavailable]);

  const projection = capsule.data?.ok ? capsule.data.projection : null;
  const cityField = useMemo(
    () => (projection ? fieldValue(projection, "city") : null),
    [projection],
  );
  const languageField = useMemo(
    () => (projection ? fieldValue(projection, "language") : null),
    [projection],
  );

  useEffect(() => {
    const value = cityField?.value;
    if (value?.kind === "city" && "citySlug" in value && typeof value.citySlug === "string")
      onCityReady?.(value.citySlug);
  }, [cityField, onCityReady]);

  const enable = useMutation({
    mutationFn: async () => {
      const initData = await waitForInitData();
      const consent = await intentCapsuleGrantConsent({ data: { initData } });
      if (!consent.ok) throw new Error(consent.reason);
      const created = await intentCapsuleCreate({ data: { initData } });
      if (!created.ok) throw new Error(created.reason);
      return created.capsuleId;
    },
    onSuccess: (id) => {
      saveCapsuleId(id);
      setCapsuleId(id);
      setError(null);
      haptic.success();
    },
    onError: (reason) => setError(capsuleErrorMessage(reason, copy)),
  });

  const addField = useMutation({
    mutationFn: async ({ kind, value }: { kind: FieldKind; value: unknown }) => {
      if (!capsuleId || !projection) throw new Error("NO_CAPSULE");
      const result = await intentCapsuleAddField({
        data: {
          initData: await waitForInitData(),
          capsuleId,
          expectedRevision: projection.revision,
          value,
          visibility: "shared",
          confidence: 1,
          operationKey: operationKey(kind),
        },
      });
      if (!result.ok) throw new Error(result.reason);
    },
    onSuccess: () => {
      setError(null);
      haptic.success();
      void queryClient.invalidateQueries({ queryKey: ["intent-capsule", capsuleId] });
    },
    onError: () => setError(copy.unavailable),
  });

  const withdraw = useMutation({
    mutationFn: async () => {
      const result = await intentCapsuleWithdrawConsent({
        data: { initData: await waitForInitData() },
      });
      if (!result.ok) throw new Error(result.reason);
    },
    onSuccess: () => {
      saveCapsuleId(null);
      setCapsuleId(null);
      setError(null);
      haptic.success();
    },
    onError: () => setError(copy.unavailable),
  });

  if (!ready || !signedIn) return null;

  return (
    <section
      className="app-section-block app-intent-capsule"
      aria-labelledby="intent-capsule-title"
    >
      <div className="intent-capsule-summary">
        <div className="min-w-0">
          <span className="app-eyebrow flex items-center gap-2">
            <LockKeyhole className="h-3.5 w-3.5" aria-hidden="true" />
            {copy.eyebrow}
          </span>
          <h2 id="intent-capsule-title">{projection ? copy.active : copy.title}</h2>
          {projection?.fields.length ? (
            <div className="intent-capsule-chips" aria-label={copy.active}>
              {projection.fields.map((field) => (
                <span key={field.id} className="intent-capsule-chip">
                  <Check className="h-3 w-3 text-brand" aria-hidden="true" />
                  {fieldLabel(field.value, locale)}
                </span>
              ))}
            </div>
          ) : (
            <p className="intent-capsule-summary-copy">{copy.description}</p>
          )}
        </div>
        <div className="intent-capsule-actions">
          <ShieldCheck className="h-5 w-5 shrink-0 text-brand" aria-hidden="true" />
          {!projection && !capsule.isLoading ? (
            <button
              type="button"
              className="btn-primary btn-compact"
              disabled={enable.isPending}
              onClick={() => enable.mutate()}
            >
              {enable.isPending ? copy.enabling : copy.enable}
            </button>
          ) : (
            <button
              type="button"
              className="btn-secondary btn-compact"
              aria-expanded={expanded}
              aria-controls="intent-capsule-details"
              onClick={() => {
                setExpanded((value) => !value);
                haptic.tap();
              }}
            >
              {expanded ? copy.collapse : copy.configure}
            </button>
          )}
        </div>
      </div>
      {error && <p className="intent-capsule-error text-xs text-signal-danger">{error}</p>}
      {expanded && projection && (
        <div id="intent-capsule-details" className="intent-capsule-details">
          <p className="text-xs text-ink-muted">
            {copy.expires}:{" "}
            {projection ? new Date(projection.expiresAt).toLocaleDateString(locale) : "…"}
          </p>
          <p className="mt-2 text-sm leading-relaxed text-ink-2">
            {projection?.fields.length ? copy.description : copy.empty}
          </p>
          <div className="mt-4 grid gap-3 sm:grid-cols-2">
            {!cityField && (
              <div className="rounded-xl border border-line p-3">
                <label className="flex items-center gap-2 text-xs font-medium text-ink-2">
                  <MapPin className="h-3.5 w-3.5 text-brand" aria-hidden="true" />
                  {copy.city}
                </label>
                <div className="mt-2 flex gap-2">
                  <select
                    className="field-control min-w-0 flex-1"
                    value={city}
                    onChange={(event) => setCity(event.target.value)}
                  >
                    {CITIES.map((item) => (
                      <option key={item.slug} value={item.slug}>
                        {cityName(item.slug, locale)}
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
                    className="btn-secondary btn-compact"
                    disabled={addField.isPending}
                    onClick={() =>
                      addField.mutate({ kind: "city", value: { kind: "city", citySlug: city } })
                    }
                  >
                    {copy.add}
                  </button>
                </div>
              </div>
            )}
            {!languageField && (
              <div className="rounded-xl border border-line p-3">
                <label className="flex items-center gap-2 text-xs font-medium text-ink-2">
                  <Languages className="h-3.5 w-3.5 text-brand" aria-hidden="true" />
                  {copy.language}
                </label>
                <div className="mt-2 flex gap-2">
                  <select
                    className="field-control min-w-0 flex-1"
                    value={language}
                    onChange={(event) => setLanguage(event.target.value)}
                  >
                    {LANGUAGES.map((item) => (
                      <option key={item} value={item}>
                        {item}
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
                    className="btn-secondary btn-compact"
                    disabled={addField.isPending}
                    onClick={() =>
                      addField.mutate({ kind: "language", value: { kind: "language", language } })
                    }
                  >
                    {copy.add}
                  </button>
                </div>
              </div>
            )}
          </div>
          <p className="mt-4 flex items-center gap-2 text-xs text-ink-muted">
            <CalendarClock className="h-3.5 w-3.5" aria-hidden="true" />
            {copy.consent}
          </p>
          <button
            type="button"
            className="mt-4 text-xs text-ink-muted underline decoration-line transition-colors hover:text-ink"
            disabled={withdraw.isPending}
            onClick={() => withdraw.mutate()}
          >
            {withdraw.isPending ? "…" : copy.disable}
          </button>
        </div>
      )}
    </section>
  );
}
