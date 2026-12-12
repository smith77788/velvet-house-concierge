import { useEffect, useId, useMemo, useRef, useState } from "react";
import { noteInquiryOpen } from "@/lib/form-followup.server";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { m } from "framer-motion";
import { Check, ChevronDown, Clock3, ShieldCheck } from "lucide-react";
import { LANGUAGES, cityName, getCity, languageLabel } from "@/lib/cities";
import { useLiveCities } from "@/lib/live-cities";
import { useI18n } from "@/lib/i18n";
import { useReplyPromise } from "@/lib/useReplyPromise";
import type { DictKey } from "@/lib/locales/ru";
import {
  inquiryPayloadKey,
  getInitData,
  haptic,
  waitForInitData,
  useClosingConfirmation,
  useMainButton,
  isTelegram,
  getTelegramUser,
  ensureBotCanWrite,
  type InquiryPayload,
} from "@/lib/telegram";
import { contactPrefill, loadSavedContact, saveContact } from "@/lib/inquiry-prefill";
import { normalizeContact } from "@/lib/contact";
import { submitInquiry } from "@/lib/inquiry.server";
import { getCampaignRef } from "@/lib/campaign-ref";
import { EASE } from "./Reveal";
import { VerifyShield } from "./VerifyShield";
import { priceGuideLabel, type PriceGuide } from "@/lib/price-guide";
import { clearDraft, loadDraft, notesWithBudget, saveDraft } from "@/lib/inquiry-draft";
import { profileBusyDays } from "@/lib/calendar.server";
import { addDays, formatDay, nextFreeDay, nextSaturday, todayKey } from "@/lib/calendar";
import { onRadioGroupKeyDown } from "@/lib/radio-group";
import { DURATIONS, DURATION_LABEL } from "@/lib/durations";
import { INQUIRY_MAX_DAYS_AHEAD, inquiryDateProblem } from "@/lib/inquiry-date";
import { DEFAULT_PROFILE_SERVICES, type ProfileServiceDefinition } from "@/lib/profile-services";
import type { ConciergeBrief } from "@/lib/concierge-brief";

type Props = {
  profileId?: string;
  profileName?: string;
  /** City of the profile being booked: the form starts with it selected. */
  citySlug?: string;
  initialDate?: string;
  /** Answers carried over from the quick-match flow. */
  initialBudget?: string;
  initialNotes?: string;
  /** Matching context carried from the quick-match flow. */
  initialBrief?: ConciergeBrief | null;
  /** Owner-edited service definitions used to label the matching context. */
  serviceDefinitions?: readonly ProfileServiceDefinition[];
  /** The booked profile's price guide, shown above the form. */
  priceGuide?: PriceGuide | null;
};

/** What to fix when the contact cannot reach the guest on the chosen channel. */
const CONTACT_ERROR: Record<string, DictKey> = {
  telegram: "form.err.contact.telegram",
  whatsapp: "form.err.contact.phone",
  phone: "form.err.contact.phone",
  email: "form.err.contact.email",
};

const METHODS: { value: string; label?: string; key?: DictKey }[] = [
  { value: "telegram", label: "Telegram" },
  { value: "whatsapp", label: "WhatsApp" },
  { value: "phone", key: "form.method.phone" },
  { value: "email", label: "Email" },
];

const FORM_COPY: Record<
  string,
  {
    guide: string;
    restored: string;
    budget: string;
    budgetPh: string;
    track: string;
    trackTg: string;
    trackTgNote: string;
    freeDay: string;
    quick: string;
    when: string;
    format: string;
    contactTitle: string;
    replyHere: string;
    change: string;
    otherDate: string;
    more: string;
    moreHint: string;
  }
> = {
  ru: {
    track: "Следить за заявкой",
    trackTg: "Следить за заявкой в Telegram",
    trackTgNote: "Статус заявки и ответ консьержа придут в бот. Номер телефона для этого не нужен.",
    freeDay: "Ближайший свободный день:",
    guide: "Ориентир",
    restored: "Мы сохранили то, что вы начали заполнять.",
    budget: "Бюджет",
    budgetPh: "Например, до 50 000 ₽",
    quick: "Меньше минуты. Обязательны только имя и контакт.",
    when: "Когда",
    format: "Формат",
    contactTitle: "Куда ответить",
    replyHere: "Ответим сюда",
    change: "Изменить",
    otherDate: "Другая дата",
    more: "Добавить пожелания",
    moreHint: "Язык, бюджет, детали. Необязательно.",
  },
  en: {
    track: "Track my request",
    trackTg: "Follow my request in Telegram",
    trackTgNote:
      "The status and the concierge's reply will arrive in the bot. No phone number needed.",
    freeDay: "Nearest free day:",
    guide: "Guide price",
    restored: "We kept what you had started to fill in.",
    budget: "Budget",
    budgetPh: "E.g. up to $700",
    quick: "Under a minute. Only your name and a contact are required.",
    when: "When",
    format: "Format",
    contactTitle: "Where to reply",
    replyHere: "We'll reply here",
    change: "Change",
    otherDate: "Another date",
    more: "Add preferences",
    moreHint: "Language, budget, details. Optional.",
  },
  ar: {
    track: "تابع طلبي",
    trackTg: "تابع طلبي في تيليجرام",
    trackTgNote: "ستصلك حالة الطلب ورد الكونسيرج في البوت. لا حاجة لرقم الهاتف.",
    freeDay: "أقرب يوم متاح:",
    guide: "سعر استرشادي",
    restored: "احتفظنا بما بدأت في تعبئته.",
    budget: "الميزانية",
    budgetPh: "مثلاً حتى 2500 درهم",
    quick: "أقل من دقيقة. المطلوب فقط الاسم ووسيلة التواصل.",
    when: "متى",
    format: "الصيغة",
    contactTitle: "أين نرد عليك",
    replyHere: "سنرد هنا",
    change: "تغيير",
    otherDate: "تاريخ آخر",
    more: "إضافة تفضيلات",
    moreHint: "اللغة، الميزانية، التفاصيل. اختياري.",
  },
};

/** The contact field follows the chosen channel: its hint and the phone keyboard. */
const CONTACT_PH: Record<string, Record<string, string>> = {
  ru: {
    telegram: "@username или телефон",
    whatsapp: "+7 999 123-45-67",
    phone: "+7 999 123-45-67",
    email: "name@example.com",
  },
  en: {
    telegram: "@username or phone",
    whatsapp: "+44 7700 900123",
    phone: "+44 7700 900123",
    email: "name@example.com",
  },
  ar: {
    telegram: "@username أو رقم الهاتف",
    whatsapp: "+971 50 123 4567",
    phone: "+971 50 123 4567",
    email: "name@example.com",
  },
};

const CONTACT_INPUT: Record<
  string,
  { type: string; inputMode: "text" | "tel" | "email"; autoComplete: string }
> = {
  telegram: { type: "text", inputMode: "text", autoComplete: "off" },
  whatsapp: { type: "tel", inputMode: "tel", autoComplete: "tel" },
  phone: { type: "tel", inputMode: "tel", autoComplete: "tel" },
  email: { type: "email", inputMode: "email", autoComplete: "email" },
};

const QUICK_DAY: Record<string, Record<"today" | "tomorrow" | "weekend", string>> = {
  ru: { today: "Сегодня", tomorrow: "Завтра", weekend: "В субботу" },
  en: { today: "Tonight", tomorrow: "Tomorrow", weekend: "Saturday" },
  ar: { today: "اليوم", tomorrow: "غداً", weekend: "السبت" },
};

/** After a request: what the concierge does next (with or without a chosen profile). */
const NEXT_STEPS: Record<string, (withProfile: boolean) => string[]> = {
  ru: (p) => [
    p
      ? "Менеджер лично уточнит, свободна ли модель на вашу дату."
      : "Менеджер лично подберёт варианты под ваш город и дату.",
    "Напишет вам в выбранный канал и назовёт условия и стоимость.",
    "Встреча назначается только после вашего подтверждения. До этого вы ничего не должны.",
  ],
  en: (p) => [
    p
      ? "A manager personally confirms the model is free on your date."
      : "A manager personally selects options for your city and date.",
    "They write to you on the channel you chose with the terms and price.",
    "Nothing is booked until you confirm. Until then you owe nothing.",
  ],
  ar: (p) => [
    p
      ? "يتأكد المدير شخصياً من أن العارضة متاحة في موعدك."
      : "يختار المدير شخصياً خيارات تناسب مدينتك وموعدك.",
    "يكتب إليك عبر القناة التي اخترتها ويخبرك بالشروط والسعر.",
    "لا يُحجز أي موعد إلا بعد تأكيدك. وحتى ذلك الحين لا تدين بشيء.",
  ],
};

export function InquiryForm({
  profileId,
  profileName,
  citySlug,
  initialDate,
  initialBudget,
  initialNotes,
  initialBrief,
  serviceDefinitions,
  priceGuide,
}: Props) {
  const { t, locale } = useI18n();
  const replyPromise = useReplyPromise();
  const [form, setForm] = useState({
    name: "",
    // A city slug (the select's value); its Russian name goes to the managers.
    city: citySlug && getCity(citySlug) ? citySlug : "",
    date: initialDate ?? "",
    duration: "",
    language: "",
    method: "telegram",
    contact: "",
    notes: initialNotes ?? "",
    budget: initialBudget ?? "",
  });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const cityChoices = useLiveCities(form.city);
  const [sent, setSent] = useState(false);
  // Sent with the guest's Telegram identity: the request then shows, with its
  // status, in "My profile".
  const [trackable, setTrackable] = useState(false);
  // Website guests: a one-time link that ties the request to their Telegram.
  const [trackUrl, setTrackUrl] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // Synchronous guard: a double tap fires twice before `busy` re-renders.
  const submitting = useRef(false);
  const [sendError, setSendError] = useState<DictKey | null>(null);
  // Honeypot: real visitors never see or fill this field.
  const [website, setWebsite] = useState("");
  const formRef = useRef<HTMLFormElement>(null);
  const dateId = useId();
  const moreId = useId();
  const C = FORM_COPY[locale] ?? FORM_COPY.en;

  // Warn (without blocking) when the chosen day is already booked.
  // Signed like the profile page's query (same cache key): a closed-catalogue
  // profile shows its booked days only to a guest the server recognises.
  const { data: busyList } = useQuery({
    queryKey: ["busy-days", profileId],
    queryFn: async () =>
      profileBusyDays({ data: { profileId: profileId!, initData: await waitForInitData(1500) } }),
    enabled: !!profileId,
    staleTime: 60_000,
  });
  const dateBusy = useMemo(
    () => !!form.date && !!busyList?.includes(form.date),
    [busyList, form.date],
  );
  const today = useMemo(() => todayKey(), []);
  // A busy day comes with the nearest free one after it, picked in one tap.
  const freeDay = useMemo(
    () =>
      dateBusy && busyList && form.date >= today ? nextFreeDay(new Set(busyList), form.date) : null,
    [busyList, dateBusy, form.date, today],
  );

  // Editing a field clears its error: it no longer stays red while being fixed.
  const set = (k: keyof typeof form, v: string) => {
    setForm((f) => ({ ...f, [k]: v }));
    const field = k === "method" ? "contact" : k;
    setErrors((cur) => {
      if (!(field in cur)) return cur;
      const { [field]: _gone, ...rest } = cur;
      return rest;
    });
  };

  const brief = useMemo<ConciergeBrief | null>(() => {
    if (!initialBrief) return null;
    const legs = (initialBrief.legs ?? []).length
      ? (initialBrief.legs ?? []).map((leg, index) =>
          index === 0
            ? {
                city: form.city || leg.city,
                date: form.date || leg.date,
              }
            : leg,
        )
      : [];
    return {
      ...initialBrief,
      city: form.city || initialBrief.city || null,
      date: form.date || initialBrief.date || null,
      budget: form.budget.trim() || initialBrief.budget || null,
      legs,
      locale: locale === "ru" || locale === "en" || locale === "ar" ? locale : "en",
    };
  }, [form.budget, form.city, form.date, initialBrief, locale]);
  const briefServices = useMemo(
    () =>
      (brief?.services ?? []).map((slug) => {
        const service = (serviceDefinitions ?? DEFAULT_PROFILE_SERVICES).find(
          (item) => item.slug === slug,
        );
        return service?.title[locale === "ru" || locale === "ar" ? locale : "en"] ?? slug;
      }),
    [brief?.services, locale, serviceDefinitions],
  );

  // Start from what we already know (last request on this device, Telegram
  // profile) — after mount, so the server-rendered form stays identical.
  const [prefilled, setPrefilled] = useState({ name: "", contact: "", method: "telegram" });
  useEffect(() => {
    const known = contactPrefill(loadSavedContact(), getTelegramUser());
    setPrefilled({
      name: known.name || "",
      contact: known.contact || "",
      method: known.method ?? "telegram",
    });
    // The booked profile's city wins; it can arrive after mount (closed catalogue).
    const profileCity = citySlug ? getCity(citySlug)?.slug : undefined;
    const draft = loadDraft(profileId, todayKey());
    if (draft) setRestored(true);
    if (draft && (draft.language || draft.notes || draft.budget)) setShowMore(true);
    setForm((f) => ({
      ...f,
      ...(draft
        ? {
            date: f.date || draft.date,
            duration: f.duration || draft.duration,
            language: f.language || draft.language,
            notes: f.notes || draft.notes,
            budget: f.budget || draft.budget,
          }
        : {}),
      name: f.name || known.name || "",
      city: f.city || profileCity || known.city || "",
      contact: f.contact || known.contact || "",
      method: f.contact ? f.method : (known.method ?? f.method),
    }));
  }, [citySlug, profileId]);
  const [restored, setRestored] = useState(false);
  // Only a name and a contact are required. Everything optional waits behind
  // one tap, so a cautious guest sees a short form rather than nine fields.
  const [showMore, setShowMore] = useState(!!(initialNotes || initialBudget));
  const [editContact, setEditContact] = useState(false);
  const [pickDate, setPickDate] = useState(false);
  const quickDays = useMemo(
    () =>
      [
        ["today", today],
        ["tomorrow", addDays(today, 1)],
        ["weekend", nextSaturday(addDays(today, 1))],
      ] as const,
    [today],
  );
  const isQuickDay = quickDays.some(([, day]) => day === form.date);
  const showDateInput = pickDate || (!!form.date && !isQuickDay) || !!errors.date;
  // A returning guest (or a Telegram one with a username) is answered where we
  // already know them: one line with "Change" instead of three fields.
  const compactContact =
    !editContact &&
    prefilled.name.trim().length >= 2 &&
    !!prefilled.contact &&
    form.name === prefilled.name &&
    form.contact === prefilled.contact &&
    form.method === prefilled.method &&
    !errors.name &&
    !errors.contact;
  // The booked profile fixes the city; the select only matters without one.
  const profileCity = citySlug ? getCity(citySlug)?.slug : undefined;
  const cityFixed = !!profileCity && form.city === profileCity && !errors.city;
  // Signed-in Telegram guests: if they leave without sending, the bot follows
  // up once (src/server/form-followup.ts).
  useEffect(() => {
    const initData = getInitData();
    if (initData) {
      void noteInquiryOpen({ data: { initData, profileId: profileId ?? null } }).catch(() => {});
    }
  }, [profileId]);
  // Keep what the guest typed if they leave before sending.
  useEffect(() => {
    if (sent) return;
    const id = window.setTimeout(
      () =>
        saveDraft(profileId, {
          date: form.date,
          duration: form.duration,
          language: form.language,
          notes: form.notes,
          budget: form.budget,
        }),
      400,
    );
    return () => window.clearTimeout(id);
  }, [form.date, form.duration, form.language, form.notes, form.budget, profileId, sent]);
  // Ask before closing only once the guest has typed something themselves —
  // not merely because their Telegram name and @username were pre-filled.
  useClosingConfirmation(
    !sent &&
      (form.name.trim() !== prefilled.name.trim() ||
        form.contact.trim() !== prefilled.contact.trim() ||
        !!form.notes.trim()),
  );

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting.current) return;
    const errs: Record<string, string> = {};
    if (form.name.trim().length < 2) errs.name = t("form.errName");
    const city = getCity(form.city);
    if (!city) errs.city = t("form.err.city");
    const contact = normalizeContact(form.method, form.contact);
    if (!form.contact.trim()) errs.contact = t("form.err.contact");
    else if (!contact) errs.contact = t(CONTACT_ERROR[form.method] ?? "form.err.contact");
    // Typed by hand past the picker's minimum, or kept from yesterday's tab.
    const dateProblem = inquiryDateProblem(form.date, todayKey());
    if (dateProblem)
      errs.date = t(dateProblem === "past" ? "form.err.datePast" : "form.err.dateFar");
    setErrors(errs);
    setSendError(null);
    if (Object.keys(errs).length || !city || !contact) {
      haptic.error();
      // Take keyboard and screen-reader users to the first field to fix; its
      // error is announced through aria-describedby.
      requestAnimationFrame(() => focusFirstError(formRef.current));
      return;
    }
    submitting.current = true;
    setBusy(true);
    const payload: InquiryPayload = {
      type: "inquiry",
      profileId: profileId ?? null,
      profileName: profileName ?? null,
      name: form.name.trim(),
      city: city.ru,
      date: form.date || undefined,
      duration: form.duration ? DURATION_LABEL[form.duration]?.ru : undefined,
      language: form.language || undefined,
      method: form.method,
      contact,
      notes: notesWithBudget(form.notes, form.budget, locale) || undefined,
      brief,
      locale,
    };
    payload.idempotencyKey = inquiryPayloadKey(payload);
    try {
      // Primary path: the server stores the lead and notifies the concierge.
      // Works on the website and in every Mini App launch mode.
      const { type: _type, ...fields } = payload;
      const initData = getInitData() || (await waitForInitData(5000));
      // Without this, a guest who never pressed «Start» in the bot gets no
      // reply at all: Telegram answers «chat not found» to every message.
      if (initData && form.method === "telegram" && (await ensureBotCanWrite()) !== true) {
        haptic.error();
        setSendError("form.err.telegramWrite");
        return;
      }
      const res = await submitInquiry({
        data: { ...fields, initData, website, campaign: getCampaignRef() },
      });
      if (res.ok) {
        setTrackable(!!initData || !!res.tracked);
        setTrackUrl(res.track ?? null);
        haptic.success();
        saveContact({
          name: payload.name,
          city: city.slug,
          method: payload.method,
          contact: payload.contact,
          tgId: getTelegramUser()?.id,
        });
        clearDraft(profileId);
        setSent(true);
      } else {
        haptic.error();
        if (res.reason === "bad_date") {
          // The day passed while the form stayed open (or the clocks disagree),
          // or it is further ahead than a request may be dated.
          const far = inquiryDateProblem(form.date, todayKey()) === "far";
          setErrors((cur) => ({
            ...cur,
            date: t(far ? "form.err.dateFar" : "form.err.datePast"),
          }));
          requestAnimationFrame(() => focusFirstError(formRef.current));
        } else setSendError(res.reason === "rate_limited" ? "form.err.rate" : "form.err.send");
      }
    } catch {
      // Never use WebApp.sendData as a transport fallback here. Telegram
      // closes the Mini App immediately after sendData, and the call has no
      // delivery acknowledgement. The draft remains intact so the guest can
      // retry when the server is reachable again.
      haptic.error();
      setSendError("form.err.send");
    } finally {
      submitting.current = false;
      setBusy(false);
    }
  };

  // Native Telegram bottom button drives the send on the money path: always
  // under the thumb, with a progress spinner while sending. The in-page button
  // stays for the website; inside Telegram it is hidden to avoid two CTAs.
  // Resolved after mount (SDK data isn't ready during SSR/hydration), so the
  // button and the native MainButton always agree.
  const [inTelegram, setInTelegram] = useState(false);
  useEffect(() => setInTelegram(isTelegram()), []);
  useMainButton(busy ? t("form.sending") : t("cta.send"), () => formRef.current?.requestSubmit(), {
    visible: inTelegram && !sent,
    progress: busy,
  });

  if (sent) {
    return (
      <m.div
        initial={{ opacity: 0, y: 12 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.8, ease: EASE }}
        className="inq-panel inq-sent text-center"
        role="status"
      >
        <div className="w-14 h-14 mx-auto grid place-items-center rounded-full border border-gold-line text-brand mb-7">
          <Check className="w-5 h-5" strokeWidth={1.25} aria-hidden="true" />
        </div>
        <h2 className="display-sm text-ink">{t("confirm.title")}</h2>
        <p className="mt-3 text-[0.9375rem] text-ink-2 max-w-sm mx-auto leading-relaxed">
          {t("confirm.lede")}
        </p>
        {/* What happens next: the cautious guest's three questions answered
            before they ask — who checks, when they hear back, what they owe. */}
        <ol className="mt-6 max-w-sm mx-auto space-y-3 text-start">
          {(NEXT_STEPS[locale] ?? NEXT_STEPS.en)(!!profileName).map((step, i) => (
            <li key={step} className="flex gap-3 text-[0.875rem] leading-relaxed text-ink-2">
              <span className="meta text-ink-muted tabular-nums pt-[2px]">
                {String(i + 1).padStart(2, "0")}
              </span>
              <span>{step}</span>
            </li>
          ))}
        </ol>
        <p className="mt-4 max-w-sm mx-auto flex items-center gap-2 text-start text-[12.5px] text-ink-2">
          <Clock3
            className="w-3.5 h-3.5 shrink-0 text-ink-muted"
            strokeWidth={1.4}
            aria-hidden="true"
          />
          {replyPromise}
        </p>
        <VerifyShield className="mt-2 max-w-sm mx-auto text-start" />
        {/* Not a dead end: the guest keeps browsing while the concierge replies. */}
        {!trackable && trackUrl && (
          <p className="mt-6 max-w-sm mx-auto text-[12.5px] leading-relaxed text-ink-2">
            {(FORM_COPY[locale] ?? FORM_COPY.en).trackTgNote}
          </p>
        )}
        <div className="mt-8 flex flex-wrap justify-center gap-3">
          {!trackable && trackUrl && (
            <a
              href={trackUrl}
              target="_blank"
              rel="noopener noreferrer"
              onClick={() => haptic.tap()}
              className="btn-primary"
            >
              {(FORM_COPY[locale] ?? FORM_COPY.en).trackTg}
            </a>
          )}
          {trackable && (
            <Link to="/me" hash="requests" className="btn-primary">
              {(FORM_COPY[locale] ?? FORM_COPY.en).track}
            </Link>
          )}
          <Link to="/profiles" className={trackable || trackUrl ? "btn-secondary" : "btn-primary"}>
            {t("confirm.catalog")}
          </Link>
          {!trackable && (
            <Link to="/" className="btn-secondary">
              {t("confirm.home")}
            </Link>
          )}
        </div>
      </m.div>
    );
  }

  return (
    <form
      ref={formRef}
      onSubmit={submit}
      noValidate
      className="inq-panel grid sm:grid-cols-2 gap-x-4 gap-y-5"
    >
      <div className="inq-panel-head sm:col-span-2">
        <span className="inq-panel-badge">
          <Clock3 aria-hidden="true" />
          {replyPromise}
        </span>
        {priceGuide && (
          <p className="mt-3 text-[13px] text-ink-2">
            {(FORM_COPY[locale] ?? FORM_COPY.en).guide}:{" "}
            <span className="text-ink tabular-nums [unicode-bidi:isolate]">
              {priceGuideLabel(priceGuide, locale)}
            </span>
          </p>
        )}
        {brief && (
          <div className="mt-3 rounded-xl border border-line bg-paper-2 px-3.5 py-3">
            <p className="meta text-ink-muted">{t("brief.title")}</p>
            <div className="mt-2 flex flex-wrap gap-1.5 text-[12px] text-ink-2">
              {brief.city && (
                <span className="chip chip-static">{cityName(brief.city, locale)}</span>
              )}
              {brief.date && (
                <span className="chip chip-static">{formatDay(brief.date, locale, true)}</span>
              )}
              {(brief.legs ?? []).length > 1 &&
                (brief.legs ?? []).slice(1).map((leg, index) => (
                  <span key={`${leg.city}-${leg.date}-${index}`} className="chip chip-static">
                    {cityName(leg.city, locale)} · {formatDay(leg.date, locale, true)}
                  </span>
                ))}
              {brief.budget && <span className="chip chip-static">{brief.budget}</span>}
              {briefServices.map((service) => (
                <span key={service} className="chip chip-static">
                  {service}
                </span>
              ))}
            </div>
            <p className="mt-2 text-[11px] leading-relaxed text-ink-muted">{t("brief.handoff")}</p>
          </div>
        )}
        <p className="mt-3 text-[12.5px] text-ink-2">{C.quick}</p>
        {restored && (
          <p className="mt-2 text-[12px] text-ink-muted">
            {(FORM_COPY[locale] ?? FORM_COPY.en).restored}
          </p>
        )}
      </div>
      <div aria-hidden="true" className="absolute -left-[9999px] h-0 w-0 overflow-hidden">
        <label>
          Website
          <input
            tabIndex={-1}
            autoComplete="off"
            value={website}
            onChange={(e) => setWebsite(e.target.value)}
          />
        </label>
      </div>
      <fieldset className="sm:col-span-2">
        <legend className="inq-label">{C.when}</legend>
        {/* Most guests mean "tonight" or "this weekend": one tap instead of a calendar. */}
        <div
          className="flex flex-wrap gap-2"
          role="radiogroup"
          aria-label={C.when}
          onKeyDown={onRadioGroupKeyDown}
        >
          {quickDays.map(([key, day]) => {
            const active = form.date === day && !pickDate;
            return (
              <button
                key={key}
                type="button"
                role="radio"
                aria-checked={active}
                tabIndex={active || (!form.date && key === "today") ? 0 : -1}
                onClick={() => {
                  haptic.select();
                  setPickDate(false);
                  set("date", active ? "" : day);
                }}
                className="chip inq-chip [--chip-h:2.5rem] text-[0.875rem]"
              >
                {(QUICK_DAY[locale] ?? QUICK_DAY.en)[key]}
              </button>
            );
          })}
          <button
            type="button"
            role="radio"
            aria-checked={showDateInput}
            tabIndex={showDateInput ? 0 : -1}
            onClick={() => {
              haptic.select();
              if (isQuickDay) set("date", "");
              setPickDate(true);
            }}
            className="chip inq-chip [--chip-h:2.5rem] text-[0.875rem]"
          >
            {C.otherDate}
          </button>
        </div>
        {showDateInput && (
          <input
            id={dateId}
            type="date"
            value={form.date}
            min={today}
            max={addDays(today, INQUIRY_MAX_DAYS_AHEAD)}
            onChange={(e) => set("date", e.target.value)}
            aria-label={t("form.date")}
            aria-invalid={!!errors.date}
            aria-describedby={
              [errors.date ? `${dateId}-err` : "", dateBusy ? `${dateId}-busy` : ""]
                .filter(Boolean)
                .join(" ") || undefined
            }
            className={`${inp(errors.date)} mt-2`}
          />
        )}
        {errors.date && (
          <p id={`${dateId}-err`} className="text-[12px] text-destructive mt-1.5">
            {errors.date}
          </p>
        )}
        {dateBusy && (
          <p id={`${dateId}-busy`} className="text-[12px] text-ink-2 mt-1.5">
            {t("cal.busyWarn")}
            {freeDay && (
              <>
                {" "}
                {C.freeDay}{" "}
                <button
                  type="button"
                  onClick={() => {
                    haptic.select();
                    set("date", freeDay);
                  }}
                  className="link-line text-ink"
                >
                  {formatDay(freeDay, locale, true)}
                </button>
              </>
            )}
          </p>
        )}
      </fieldset>

      <fieldset className="sm:col-span-2">
        <legend className="inq-label">
          {C.format} · {t("common.optional")}
        </legend>
        <div
          className="flex flex-wrap gap-2"
          role="radiogroup"
          aria-label={C.format}
          onKeyDown={onRadioGroupKeyDown}
        >
          {DURATIONS.map((d, i) => {
            const active = form.duration === d;
            return (
              <button
                key={d}
                type="button"
                role="radio"
                aria-checked={active}
                tabIndex={active || (!form.duration && i === 0) ? 0 : -1}
                onClick={() => {
                  haptic.select();
                  set("duration", active ? "" : d);
                }}
                className="chip inq-chip [--chip-h:2.5rem] text-[0.875rem]"
              >
                {DURATION_LABEL[d][locale]}
              </button>
            );
          })}
        </div>
      </fieldset>

      {compactContact ? (
        <div className="sm:col-span-2">
          <p className="inq-label">{C.contactTitle}</p>
          <div className="inq-known">
            <ShieldCheck className="inq-known-icon" strokeWidth={1.4} aria-hidden="true" />
            <div className="min-w-0 flex-1">
              <p className="truncate text-ink">
                {form.name} ·{" "}
                <span dir={form.method === "telegram" ? undefined : "ltr"}>{form.contact}</span>
              </p>
              <p className="text-[12px] text-ink-muted">
                {C.replyHere}:{" "}
                {(() => {
                  const m = METHODS.find((x) => x.value === form.method);
                  return m?.key ? t(m.key) : m?.label;
                })()}
              </p>
            </div>
            <button
              type="button"
              onClick={() => {
                haptic.tap();
                setEditContact(true);
              }}
              className="link-line shrink-0 text-[0.875rem] text-ink"
            >
              {C.change}
            </button>
          </div>
        </div>
      ) : (
        <>
          <Field label={t("form.name")} error={errors.name}>
            {(id, describedBy) => (
              <input
                id={id}
                value={form.name}
                onChange={(e) => set("name", e.target.value)}
                autoComplete="given-name"
                maxLength={120}
                aria-invalid={!!errors.name}
                aria-describedby={describedBy}
                className={inp(errors.name)}
              />
            )}
          </Field>
          <fieldset className="sm:col-span-2">
            <legend className="inq-label">{t("form.method")}</legend>
            <div
              className="grid grid-cols-2 sm:grid-cols-4 gap-2"
              role="radiogroup"
              aria-label={t("form.method")}
              onKeyDown={onRadioGroupKeyDown}
            >
              {METHODS.map((m) => {
                const active = form.method === m.value;
                return (
                  <button
                    key={m.value}
                    type="button"
                    role="radio"
                    aria-checked={active}
                    tabIndex={active ? 0 : -1}
                    onClick={() => {
                      haptic.select();
                      set("method", m.value);
                    }}
                    className="chip inq-chip [--chip-h:2.75rem] w-full"
                  >
                    {m.key ? t(m.key) : m.label}
                  </button>
                );
              })}
            </div>
          </fieldset>
          <div className="sm:col-span-2">
            <Field label={t("form.contact")} error={errors.contact}>
              {(id, describedBy) => (
                <input
                  id={id}
                  value={form.contact}
                  onChange={(e) => set("contact", e.target.value)}
                  placeholder={
                    (CONTACT_PH[locale] ?? CONTACT_PH.en)[form.method] ?? t("form.contactPh")
                  }
                  type={(CONTACT_INPUT[form.method] ?? CONTACT_INPUT.telegram).type}
                  inputMode={(CONTACT_INPUT[form.method] ?? CONTACT_INPUT.telegram).inputMode}
                  autoComplete={(CONTACT_INPUT[form.method] ?? CONTACT_INPUT.telegram).autoComplete}
                  dir={form.method === "telegram" ? undefined : "ltr"}
                  maxLength={200}
                  aria-invalid={!!errors.contact}
                  aria-describedby={describedBy}
                  className={inp(errors.contact)}
                />
              )}
            </Field>
          </div>
        </>
      )}

      {!cityFixed && (
        <Field label={t("form.city")} error={errors.city}>
          {(id, describedBy) => (
            <SelectWrap>
              <select
                id={id}
                value={form.city}
                onChange={(e) => set("city", e.target.value)}
                aria-invalid={!!errors.city}
                aria-describedby={describedBy}
                className={sel(errors.city)}
              >
                <option value="">{t("form.choose")}</option>
                {cityChoices.map((c) => (
                  <option key={c.slug} value={c.slug}>
                    {cityName(c.slug, locale)}
                  </option>
                ))}
              </select>
            </SelectWrap>
          )}
        </Field>
      )}

      <div className="sm:col-span-2">
        <button
          type="button"
          aria-expanded={showMore}
          aria-controls={moreId}
          onClick={() => {
            haptic.tap();
            setShowMore((v) => !v);
          }}
          className="inq-more"
        >
          <span>
            <span className="block text-ink">{C.more}</span>
            <span className="block text-[12px] text-ink-muted">{C.moreHint}</span>
          </span>
          <ChevronDown
            className={`w-4 h-4 shrink-0 text-brand transition-transform ${showMore ? "rotate-180" : ""}`}
            strokeWidth={1.4}
            aria-hidden="true"
          />
        </button>
      </div>
      {showMore && (
        <div id={moreId} className="sm:col-span-2 grid gap-y-5">
          <Field label={t("form.lang")}>
            {(id) => (
              <SelectWrap>
                <select
                  id={id}
                  value={form.language}
                  onChange={(e) => set("language", e.target.value)}
                  className={sel()}
                >
                  <option value="">{t("form.choose")}</option>
                  {LANGUAGES.map((l) => (
                    <option key={l} value={l}>
                      {languageLabel(l, locale)}
                    </option>
                  ))}
                </select>
              </SelectWrap>
            )}
          </Field>
          <Field label={C.budget}>
            {(id) => (
              <input
                id={id}
                value={form.budget}
                onChange={(e) => set("budget", e.target.value)}
                maxLength={60}
                autoComplete="off"
                placeholder={C.budgetPh}
                className={inp()}
              />
            )}
          </Field>
          <Field label={t("form.notes")}>
            {(id) => (
              <textarea
                id={id}
                value={form.notes}
                onChange={(e) => set("notes", e.target.value)}
                rows={3}
                maxLength={2000}
                placeholder={t("form.notesPh")}
                className={`${inp()} resize-none leading-relaxed`}
              />
            )}
          </Field>
        </div>
      )}

      <div className="sm:col-span-2 pt-2">
        <button
          type="submit"
          disabled={busy}
          className={`btn-primary inq-submit w-full ${inTelegram ? "hidden" : ""}`}
        >
          {busy ? t("form.sending") : t("cta.send")}
        </button>
        {sendError && (
          <p role="alert" className="mt-3 text-[13px] text-destructive">
            {t(sendError)}
          </p>
        )}
        <p className="mt-4 text-[12px] leading-relaxed text-ink-muted flex items-start gap-2">
          <ShieldCheck
            className="w-3.5 h-3.5 shrink-0 mt-[2px]"
            strokeWidth={1.4}
            aria-hidden="true"
          />
          {t("form.privacy")}
        </p>
      </div>
    </form>
  );
}

const inp = (error?: string) => `inq-input ${error ? "is-invalid" : ""}`;
const sel = (error?: string) =>
  `inq-input inq-select appearance-none cursor-pointer ${error ? "is-invalid" : ""}`;

function SelectWrap({ children }: { children: React.ReactNode }) {
  return (
    <div className="relative">
      {children}
      <ChevronDown
        className="pointer-events-none absolute end-4 top-1/2 -translate-y-1/2 w-4 h-4 text-brand"
        strokeWidth={1.4}
        aria-hidden="true"
      />
    </div>
  );
}

function Field({
  label,
  error,
  children,
}: {
  label: string;
  error?: string;
  children: (id: string, describedBy: string | undefined) => React.ReactNode;
}) {
  const id = useId();
  const errId = `${id}-err`;
  return (
    <div>
      <label htmlFor={id} className="inq-label">
        {label}
      </label>
      {children(id, error ? errId : undefined)}
      {error && (
        <p id={errId} className="text-[12px] text-destructive mt-1.5">
          {error}
        </p>
      )}
    </div>
  );
}

/**
 * Focus the first field to fix and bring it, with its message under it, to the
 * middle of the screen: a bare focus can leave the error below the fold or
 * behind the on-screen keyboard.
 */
function focusFirstError(form: HTMLFormElement | null) {
  const field = form?.querySelector<HTMLElement>('[aria-invalid="true"]');
  if (!field) return;
  field.focus({ preventScroll: true });
  const reduce = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
  field.scrollIntoView({ block: "center", behavior: reduce ? "auto" : "smooth" });
}
