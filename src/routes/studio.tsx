import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Ban,
  CalendarDays,
  Check,
  ChevronDown,
  ExternalLink,
  FileCheck2,
  Clock3,
  Flag,
  ImagePlus,
  MapPin,
  RefreshCw,
  Save,
  ShieldCheck,
  Users,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { toast } from "@/lib/toast";
import {
  studioGet,
  studioSetBusy,
  studioSubmitPhoto,
  studioUpdateProfile,
  type StudioState,
} from "@/lib/studio.server";
import { appChatAction } from "@/lib/model-chat.server";
import { CITIES, cityName } from "@/lib/cities";
import { addDays, formatDay, todayKey } from "@/lib/calendar";
import { useChatAuth } from "@/lib/use-chat-auth";
import { useI18n } from "@/lib/i18n";
import { BRAND, localeFromSearch } from "@/lib/site";
import { confirmAction, haptic } from "@/lib/telegram";
import { CHAT_TEXT } from "@/lib/chat-text";
import { useAppBack } from "@/lib/use-app-back";
import { StoryShareButton } from "@/components/site/StoryShare";
import { PRIVATE_TITLE } from "@/lib/locales/seo";

export const Route = createFileRoute("/studio")({
  head: ({ match }) => ({
    meta: [
      { title: `${PRIVATE_TITLE.studio[localeFromSearch(match.search)]} — ${BRAND.name}` },
      { name: "robots", content: "noindex, nofollow" },
      { name: "description", content: "Private model profile controls." },
      { property: "og:locale", content: localeFromSearch(match.search) },
    ],
  }),
  component: StudioPage,
});

const COPY = {
  ru: {
    eyebrow: "Кабинет модели",
    title: "Твоя анкета под контролем",
    lede: "Обновляй города и доступность сама. Новые фотографии сначала увидит менеджер — публикация без проверки невозможна.",
    signin: "Открой кабинет из Telegram или войди через Telegram в профиле.",
    signinCta: "Открыть профиль",
    noProfile:
      "Здесь можно разместить анкету, подтвердить профиль и управлять им. Первый шаг открывается в защищённом Telegram-боте.",
    startOnboarding: "Начать или продолжить в боте",
    verification: "Статус размещения и проверки",
    awaitingConsent: "Ждём подтверждение модели",
    shareConsent: "Отправить ссылку модели",
    awaitingAge: "Нужно подтвердить 18+",
    sendDocument: "Отправить документ в боте",
    underReview: "Анкета на проверке менеджера",
    verified: "Профиль проверен",
    verifiedHint:
      "Согласие и возраст подтверждены. Дальше можно управлять городами и доступностью.",
    continueBot: "Открыть защищённый шаг в Telegram",
    dbUnavailable: "Кабинет временно недоступен. Повтори попытку через минуту.",
    retry: "Повторить",
    profile: "Анкета",
    role: { chat: "модель", owner: "владелица", agency: "агентство", manager: "менеджер" },
    published: "Опубликована",
    draft: "Скрыта до проверки",
    availability: "Общая доступность",
    availabilityHint: "Это ориентир для каталога. Конкретную дату менеджер подтверждает отдельно.",
    available: "Свободна",
    limited: "Ограниченно",
    unavailable: "Не принимаю запросы",
    travel: "Готова к поездкам",
    travelHint: "Разрешить менеджеру предлагать тебя в других городах.",
    cities: "Города присутствия",
    citiesHint: "Можно выбрать несколько городов. Один город отмечен основным.",
    primary: "Основной",
    save: "Сохранить изменения",
    saved: "Изменения сохранены",
    stale: "Анкета изменилась в другом месте. Обнови данные и повтори.",
    calendar: "Занятость по датам",
    calendarHint:
      "Отметь дни, когда ты точно занята. Пустой день не означает подтверждённую доступность.",
    busy: "Занята",
    free: "Свободна",
    saveCalendar: "Сохранить календарь",
    calendarSaved: "Календарь обновлён",
    photos: "Фотографии на проверке",
    photosHint: "Новые фото не заменяют опубликованные, пока менеджер их не одобрит.",
    stats: (r: number, v: number) => `За 30 дней: заявок ${r}, просмотров ${v}`,
    maxPending: (n: number) => `Не больше ${n} фото на проверке одновременно`,
    addPhoto: "Отправить новое фото",
    photoPending: "На проверке",
    photoApproved: "Одобрено",
    photoRejected: "Нужно другое фото",
    photoSent: "Фото отправлено менеджеру",
    chats: "Сообщения от гостей",
    chatsHint:
      "Гость не видит твой Telegram. Здесь можно открыть чат, заблокировать или отправить жалобу.",
    openChat: "Открыть",
    verifiedGuest: "Проверенный гость",
    block: "Заблокировать",
    unblock: "Разблокировать",
    report: "Пожаловаться",
    blockConfirm: "Заблокировать этого гостя? Он больше не сможет писать в этот чат.",
    reportConfirm: "Отправить переписку модератору?",
    blocked: "Заблокирован",
    closed: "Закрыт",
    audit: "История изменений",
    auditHint: "Системный журнал твоей анкеты: кто и что изменил.",
    profileUpdated: "Профиль и города обновлены",
    availabilityUpdated: "Календарь занятости обновлён",
    photoSubmitted: "Фото отправлено на проверку",
    photoReviewed: "Решение по фото",
    created: "Анкета создана",
    statusApproved: "одобрено",
    statusRejected: "отклонено",
    statusPending: "на проверке",
    changedBy: "изменил",
    details: "Подробнее",
    error: "Не удалось сохранить. Попробуй ещё раз.",
    uploadError: "Не удалось подготовить фото.",
  },
  en: {
    eyebrow: "Model cabinet",
    title: "Your profile, under your control",
    lede: "Update cities and availability yourself. New photos go to a manager first — nothing is published without review.",
    signin: "Open the cabinet from Telegram or sign in with Telegram in your profile.",
    signinCta: "Open profile",
    noProfile:
      "This is where you submit, verify and manage a profile. The first step opens in the protected Telegram bot.",
    startOnboarding: "Start or continue in the bot",
    verification: "Placement and verification",
    awaitingConsent: "Waiting for the model's confirmation",
    shareConsent: "Send the model's link",
    awaitingAge: "18+ verification required",
    sendDocument: "Send document in the bot",
    underReview: "Profile is under manager review",
    verified: "Profile verified",
    verifiedHint: "Consent and age are confirmed. You can now manage cities and availability.",
    continueBot: "Open the protected Telegram step",
    dbUnavailable: "The cabinet is temporarily unavailable. Try again in a minute.",
    retry: "Retry",
    profile: "Profile",
    role: { chat: "model", owner: "owner", agency: "agency", manager: "manager" },
    published: "Published",
    draft: "Hidden until review",
    availability: "General availability",
    availabilityHint:
      "This is a guide for the catalogue. A manager confirms a specific date separately.",
    available: "Available",
    limited: "Limited",
    unavailable: "Not accepting requests",
    travel: "Open to travel",
    travelHint: "Let the manager suggest you in other cities.",
    cities: "Cities",
    citiesHint: "Select multiple cities if needed. One city is primary.",
    primary: "Primary",
    save: "Save changes",
    saved: "Changes saved",
    stale: "The profile changed elsewhere. Refresh and try again.",
    calendar: "Busy dates",
    calendarHint:
      "Mark dates when you are definitely busy. An empty date is not a confirmed promise.",
    busy: "Busy",
    free: "Free",
    saveCalendar: "Save calendar",
    calendarSaved: "Calendar updated",
    photos: "Photos pending review",
    photosHint: "New photos do not replace published ones until a manager approves them.",
    stats: (r: number, v: number) => `Last 30 days: ${r} requests · ${v} views`,
    maxPending: (n: number) => `Up to ${n} photos in review at once`,
    addPhoto: "Send a new photo",
    photoPending: "Pending",
    photoApproved: "Approved",
    photoRejected: "Please send another",
    photoSent: "Photo sent to the manager",
    chats: "Guest messages",
    chatsHint: "Guests do not see your Telegram. Open a chat, block a guest or report it here.",
    openChat: "Open",
    verifiedGuest: "Verified guest",
    block: "Block",
    unblock: "Unblock",
    report: "Report",
    blockConfirm: "Block this guest? They will no longer be able to write in this chat.",
    reportConfirm: "Send this conversation to a moderator?",
    blocked: "Blocked",
    closed: "Closed",
    audit: "Change history",
    auditHint: "An audit trail for your profile: what changed and who changed it.",
    profileUpdated: "Profile and cities updated",
    availabilityUpdated: "Busy calendar updated",
    photoSubmitted: "Photo sent for review",
    photoReviewed: "Photo decision",
    created: "Profile created",
    statusApproved: "approved",
    statusRejected: "rejected",
    statusPending: "pending",
    changedBy: "changed by",
    details: "Details",
    error: "Could not save. Please try again.",
    uploadError: "Could not prepare the photo.",
  },
  ar: {
    eyebrow: "لوحة العارضة",
    title: "ملفك تحت سيطرتك",
    lede: "حدّثي المدن والتوافر بنفسك. تُرسل الصور الجديدة إلى المدير أولاً ولا تُنشر دون مراجعة.",
    signin: "افتحي اللوحة من تيليجرام أو سجّلي الدخول عبر تيليجرام في ملفك.",
    signinCta: "افتحي الملف",
    noProfile:
      "هنا يمكنك إضافة الملف والتحقق منه وإدارته. تبدأ الخطوة الأولى داخل بوت تيليجرام المحمي.",
    startOnboarding: "ابدئي أو تابعي في البوت",
    verification: "حالة النشر والتحقق",
    awaitingConsent: "بانتظار تأكيد العارضة",
    shareConsent: "إرسال رابط العارضة",
    awaitingAge: "يلزم تأكيد 18+",
    sendDocument: "إرسال الوثيقة في البوت",
    underReview: "الملف قيد مراجعة المدير",
    verified: "تم التحقق من الملف",
    verifiedHint: "تم تأكيد الموافقة والعمر. يمكنك الآن إدارة المدن والتوافر.",
    continueBot: "فتح الخطوة المحمية في تيليجرام",
    dbUnavailable: "اللوحة غير متاحة مؤقتاً. حاولي بعد دقيقة.",
    retry: "إعادة المحاولة",
    profile: "الملف",
    role: { chat: "عارضة", owner: "مالكة", agency: "وكالة", manager: "مدير" },
    published: "منشور",
    draft: "مخفي حتى المراجعة",
    availability: "التوافر العام",
    availabilityHint: "هذه إشارة للكتالوج. يؤكد المدير التاريخ المحدد بشكل منفصل.",
    available: "متاحة",
    limited: "متاحة بشكل محدود",
    unavailable: "لا أقبل طلبات",
    travel: "متاحة للسفر",
    travelHint: "السماح للمدير باقتراحك في مدن أخرى.",
    cities: "مدن الحضور",
    citiesHint: "يمكن اختيار عدة مدن، مع تحديد مدينة أساسية واحدة.",
    primary: "أساسية",
    save: "حفظ التغييرات",
    saved: "تم حفظ التغييرات",
    stale: "تغيّر الملف في مكان آخر. حدّثي البيانات وحاولي مجدداً.",
    calendar: "التواريخ المشغولة",
    calendarHint:
      "حددي الأيام التي تكونين فيها مشغولة بالتأكيد. اليوم الفارغ لا يعني تأكيد التوافر.",
    busy: "مشغولة",
    free: "متاحة",
    saveCalendar: "حفظ التقويم",
    calendarSaved: "تم تحديث التقويم",
    photos: "صور قيد المراجعة",
    photosHint: "لا تستبدل الصور الجديدة المنشورة حتى يوافق المدير عليها.",
    stats: (r: number, v: number) => `آخر 30 يومًا: ${r} طلبات · ${v} مشاهدات`,
    maxPending: (n: number) => `حتى ${n} صور قيد المراجعة في وقت واحد`,
    addPhoto: "إرسال صورة جديدة",
    photoPending: "قيد المراجعة",
    photoApproved: "تمت الموافقة",
    photoRejected: "أرسلي صورة أخرى",
    photoSent: "أُرسلت الصورة إلى المدير",
    chats: "رسائل الضيوف",
    chatsHint: "لا يرى الضيف حسابك في تيليجرام. افتحي المحادثة أو احظري الضيف أو أبلغي عنها.",
    openChat: "فتح",
    verifiedGuest: "ضيف موثّق",
    block: "حظر",
    unblock: "إلغاء الحظر",
    report: "إبلاغ",
    blockConfirm: "حظر هذا الضيف؟ لن يتمكن من الكتابة في هذه المحادثة.",
    reportConfirm: "إرسال هذه المحادثة إلى المشرف؟",
    blocked: "محظور",
    closed: "مغلقة",
    audit: "سجل التغييرات",
    auditHint: "سجل آمن لملفك: ما الذي تغيّر ومن غيّره.",
    profileUpdated: "تم تحديث الملف والمدن",
    availabilityUpdated: "تم تحديث تقويم الانشغال",
    photoSubmitted: "أُرسلت الصورة للمراجعة",
    photoReviewed: "قرار الصورة",
    created: "تم إنشاء الملف",
    statusApproved: "تمت الموافقة",
    statusRejected: "مرفوضة",
    statusPending: "قيد المراجعة",
    changedBy: "بواسطة",
    details: "التفاصيل",
    error: "تعذر الحفظ. حاولي مرة أخرى.",
    uploadError: "تعذر تجهيز الصورة.",
  },
} as const;

type StudioReady = Extract<StudioState, { ok: true }>;
type StudioProfile = StudioReady["profiles"][number];
type StudioDetails = StudioReady["details"];
type Copy = Omit<(typeof COPY)["ru"], "role"> & {
  role: Record<StudioProfile["link"], string>;
};
type ProfileDraft = Pick<StudioProfile, "availability" | "travelAvailable" | "locations">;

const availabilityLabels = (T: Copy) => ({
  available: T.available,
  limited: T.limited,
  unavailable: T.unavailable,
});

function newKey(prefix: string) {
  const id =
    typeof crypto !== "undefined" && "randomUUID" in crypto
      ? crypto.randomUUID()
      : `${Date.now()}-${Math.random()}`;
  return `${prefix}-${id}`;
}

async function imageBase64(file: File): Promise<string> {
  if (typeof createImageBitmap !== "function") {
    return await new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result).split(",")[1] ?? "");
      reader.onerror = () => reject(reader.error ?? new Error("read failed"));
      reader.readAsDataURL(file);
    });
  }
  const bitmap = await createImageBitmap(file);
  const scale = Math.min(1, 2560 / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(bitmap.width * scale));
  canvas.height = Math.max(1, Math.round(bitmap.height * scale));
  const context = canvas.getContext("2d");
  if (!context) throw new Error("canvas unavailable");
  context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  return canvas.toDataURL("image/jpeg", 0.88).split(",")[1] ?? "";
}

function errorMessage(error: unknown, fallback: string, stale: string) {
  const message = error instanceof Error ? error.message : "";
  return message === "STALE_PROFILE" ? stale : fallback;
}

function StudioPage() {
  const { locale } = useI18n();
  const T = COPY[locale] as Copy;
  const nav = useNavigate();
  const qc = useQueryClient();
  const { initData, ready } = useChatAuth();
  const [profileId, setProfileId] = useState<string | undefined>();
  const [draft, setDraft] = useState<ProfileDraft | null>(null);
  const [busy, setBusy] = useState<Set<string>>(new Set());
  const [today] = useState(todayKey);
  const uploadRef = useRef<HTMLInputElement>(null);
  useAppBack(() => nav({ to: "/me" }));

  const queryKey = ["studio", profileId ?? "default"];
  const q = useQuery({
    queryKey,
    queryFn: () => studioGet({ data: { initData, profileId } }),
    enabled: ready,
    refetchInterval: 30_000,
  });
  const state = q.data;
  const details = state?.ok ? state.details : null;
  const profile = details?.profile ?? null;
  const profileSnapshot = useRef<{ profile: StudioProfile | null; details: StudioDetails | null }>({
    profile: null,
    details: null,
  });
  profileSnapshot.current = { profile, details };
  const profileSignature = profile
    ? `${profile.id}:${profile.updatedAt}:${profile.availability}:${profile.travelAvailable}:${JSON.stringify(profile.locations)}`
    : "";
  const busySignature = details?.busyDays.join(",") ?? "";

  useEffect(() => {
    if (state?.ok && !profileId) setProfileId(state.details.profile.id);
  }, [profileId, state]);
  useEffect(() => {
    const current = profileSnapshot.current;
    if (!current.profile || !current.details) return;
    setDraft({
      availability: current.profile.availability,
      travelAvailable: current.profile.travelAvailable,
      locations: current.profile.locations.map((location) => ({ ...location })),
    });
    setBusy(new Set(current.details.busyDays));
  }, [profileSignature, busySignature]);

  const invalidate = () => void qc.invalidateQueries({ queryKey: ["studio"] });
  const saveProfile = useMutation({
    mutationFn: async () => {
      if (!profile || !draft) throw new Error("PROFILE_NOT_READY");
      return await studioUpdateProfile({
        data: {
          initData,
          profileId: profile.id,
          availability: draft.availability,
          travelAvailable: draft.travelAvailable,
          locations: draft.locations,
          expectedUpdatedAt: profile.updatedAt,
          idempotencyKey: newKey("studio-profile"),
        },
      });
    },
    onSuccess: () => {
      haptic.success();
      toast.success(T.saved);
      invalidate();
    },
    onError: (error) => {
      haptic.error();
      toast.error(errorMessage(error, T.error, T.stale));
    },
  });

  const saveBusy = useMutation({
    mutationFn: async () => {
      if (!profile || !details) throw new Error("PROFILE_NOT_READY");
      const original = new Set(details.busyDays);
      return await studioSetBusy({
        data: {
          initData,
          profileId: profile.id,
          busy: [...busy].filter((day) => !original.has(day)),
          free: [...original].filter((day) => !busy.has(day)),
          idempotencyKey: newKey("studio-busy"),
        },
      });
    },
    onSuccess: () => {
      haptic.success();
      toast.success(T.calendarSaved);
      invalidate();
    },
    onError: () => {
      haptic.error();
      toast.error(T.error);
    },
  });

  const upload = useMutation({
    mutationFn: async (file: File) => {
      if (!profile) throw new Error("PROFILE_NOT_READY");
      const image = await imageBase64(file);
      const result = await studioSubmitPhoto({ data: { initData, profileId: profile.id, image } });
      if (!result.ok) throw new Error(result.error);
      return result;
    },
    onSuccess: () => {
      haptic.success();
      toast.success(T.photoSent);
      invalidate();
    },
    onError: (error) => {
      haptic.error();
      toast.error(error instanceof Error ? error.message : T.uploadError);
    },
  });

  const chatAction = useMutation({
    mutationFn: (data: { chatId: string; action: "block" | "unblock" | "report" }) =>
      appChatAction({ data: { initData, ...data } }),
    onSuccess: (result) => {
      (result.ok ? toast.success : toast.error)(result.message);
      invalidate();
    },
    onError: () => toast.error(T.error),
  });

  const citySet = useMemo(
    () => new Set(draft?.locations.map((location) => location.citySlug) ?? []),
    [draft],
  );
  const toggleCity = (slug: string) => {
    setDraft((current) => {
      if (!current) return current;
      const has = current.locations.some((location) => location.citySlug === slug);
      if (has && current.locations.length === 1) return current;
      let locations = has
        ? current.locations.filter((location) => location.citySlug !== slug)
        : [
            ...current.locations,
            { citySlug: slug, primary: false, order: current.locations.length },
          ];
      if (!locations.some((location) => location.primary) && locations[0])
        locations = locations.map((location, index) => ({ ...location, primary: index === 0 }));
      return {
        ...current,
        locations: locations.map((location, index) => ({ ...location, order: index })),
      };
    });
  };
  const setPrimary = (slug: string) =>
    setDraft((current) =>
      current
        ? {
            ...current,
            locations: current.locations.map((location) => ({
              ...location,
              primary: location.citySlug === slug,
            })),
          }
        : current,
    );

  const days = Array.from({ length: 21 }, (_, index) => addDays(today, index));
  const pendingCount = details?.photos.filter((photo) => photo.status === "pending").length ?? 0;
  const canEdit = !!draft && !!profile;

  if (!ready || q.isPending) return <Loading />;
  if (!state?.ok) {
    const message =
      state?.reason === "signin"
        ? T.signin
        : state?.reason === "none"
          ? T.noProfile
          : T.dbUnavailable;
    return (
      <section className="container-narrow pt-10 md:pt-20 pb-20">
        <p className="meta text-ink-muted">{T.eyebrow}</p>
        <h1 className="mt-5 display-lg text-ink">{T.title}</h1>
        <p className="mt-5 lede max-w-xl">{message}</p>
        <div className="mt-8 flex flex-wrap gap-3">
          <Link to="/me" className="btn-primary">
            {T.signinCta}
          </Link>
          {state?.botUsername && (
            <a
              className="btn-secondary"
              href={`https://t.me/${state.botUsername}?start=join`}
              target="_blank"
              rel="noreferrer"
            >
              {T.startOnboarding} <ExternalLink className="h-4 w-4" aria-hidden="true" />
            </a>
          )}
          <button type="button" className="btn-secondary" onClick={() => void q.refetch()}>
            <RefreshCw className="h-4 w-4" aria-hidden="true" /> {T.retry}
          </button>
        </div>
      </section>
    );
  }

  return (
    <section className="container-page pt-8 md:pt-16 pb-24">
      <header className="max-w-3xl">
        <p className="meta text-ink-muted flex items-center gap-3">
          <span className="h-px w-8 bg-line-strong" aria-hidden="true" />
          {T.eyebrow}
        </p>
        <div className="mt-5 flex flex-wrap items-start justify-between gap-5">
          <div>
            <h1 className="display-lg text-ink">{T.title}</h1>
            <p className="mt-4 lede max-w-2xl">{T.lede}</p>
          </div>
          <ShieldCheck className="h-10 w-10 text-brand" strokeWidth={1.1} aria-hidden="true" />
        </div>
      </header>

      {state.profiles.length > 1 && (
        <label className="mt-8 block max-w-md">
          <span className="mb-2 block text-sm text-ink-2">{T.profile}</span>
          <span className="relative block">
            <select
              value={profile?.id ?? ""}
              onChange={(event) => {
                haptic.select();
                setProfileId(event.target.value);
              }}
              className="field w-full appearance-none pe-10"
            >
              {state.profiles.map((item) => (
                <option value={item.id} key={item.id}>
                  {item.name} · {cityName(item.city, locale)}
                </option>
              ))}
            </select>
            <ChevronDown
              className="pointer-events-none absolute end-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-muted"
              aria-hidden="true"
            />
          </span>
        </label>
      )}

      {profile && details && (
        <>
          <div className="mt-8 grid gap-3 sm:grid-cols-3 max-w-5xl">
            <div className="border border-line rounded-2xl bg-paper-2/50 p-4">
              <p className="meta-xs text-ink-muted">{T.profile}</p>
              <p className="mt-2 serif text-xl text-ink">{profile.name}</p>
              <p className="mt-1 text-xs text-ink-muted">
                {T.role[profile.link]} · {profile.status === "published" ? T.published : T.draft}
              </p>
              {profile.status === "published" && (
                <StoryShareButton
                  profileId={profile.id}
                  name={profile.name}
                  botUsername={state.botUsername ?? null}
                  locale={locale}
                />
              )}
            </div>
            <div className="border border-line rounded-2xl bg-paper-2/50 p-4">
              <p className="meta-xs text-ink-muted">{T.chats}</p>
              <p className="mt-2 serif text-xl text-ink">{details.chats.length}</p>
              <p className="mt-1 text-xs text-ink-muted">
                {T.stats(details.stats.requests30, details.stats.views30)}
              </p>
            </div>
            <div className="border border-line rounded-2xl bg-paper-2/50 p-4">
              <p className="meta-xs text-ink-muted">{T.photos}</p>
              <p className="mt-2 serif text-xl text-ink">{pendingCount}</p>
              <p className="mt-1 text-xs text-ink-muted">
                {T.maxPending(details.maxPendingPhotos)}
              </p>
            </div>
          </div>

          <section
            className="mt-6 max-w-5xl border border-brand/30 bg-brand/5 p-5 md:p-7"
            aria-labelledby="studio-verification"
          >
            <div className="flex items-start justify-between gap-4">
              <div>
                <p className="meta text-brand">00</p>
                <h2 id="studio-verification" className="mt-2 display-sm text-ink">
                  {T.verification}
                </h2>
              </div>
              <FileCheck2 className="h-5 w-5 text-brand" aria-hidden="true" />
            </div>
            <p className="mt-4 text-sm leading-relaxed text-ink-muted">
              {profile.moderation === "awaiting_consent"
                ? T.awaitingConsent
                : profile.moderation === "awaiting_age"
                  ? T.awaitingAge
                  : profile.moderation === "pending"
                    ? T.underReview
                    : profile.ageVerified
                      ? T.verifiedHint
                      : T.underReview}
            </p>
            <div className="mt-5 flex flex-wrap gap-3">
              {profile.moderation === "awaiting_consent" &&
                profile.consentToken &&
                state.botUsername && (
                  <a
                    className="btn-primary"
                    href={`https://t.me/share/url?url=${encodeURIComponent(`https://t.me/${state.botUsername}?start=c_${profile.consentToken}`)}&text=${encodeURIComponent("Пожалуйста, подтверди свою анкету в Telegram")}`}
                    target="_blank"
                    rel="noreferrer"
                  >
                    {T.shareConsent} <ExternalLink className="h-4 w-4" aria-hidden="true" />
                  </a>
                )}
              {profile.moderation === "awaiting_age" && state.botUsername && (
                <a
                  className="btn-primary"
                  href={`https://t.me/${state.botUsername}?start=doc_${profile.id}`}
                  target="_blank"
                  rel="noreferrer"
                >
                  {T.sendDocument} <ExternalLink className="h-4 w-4" aria-hidden="true" />
                </a>
              )}
              {!profile.ageVerified &&
                profile.moderation !== "awaiting_consent" &&
                state.botUsername && (
                  <a
                    className="btn-secondary"
                    href={`https://t.me/${state.botUsername}?start=join`}
                    target="_blank"
                    rel="noreferrer"
                  >
                    {T.continueBot} <ExternalLink className="h-4 w-4" aria-hidden="true" />
                  </a>
                )}
            </div>
          </section>

          <div className="mt-10 grid gap-6 xl:grid-cols-2 max-w-6xl">
            <section
              className="border border-line rounded-2xl bg-paper-2/30 p-5 md:p-7"
              aria-labelledby="studio-profile-settings"
            >
              <div className="flex items-start justify-between gap-4">
                <div>
                  <p className="meta text-ink-muted">01</p>
                  <h2 id="studio-profile-settings" className="mt-2 display-sm text-ink">
                    {T.availability}
                  </h2>
                  <p className="mt-2 text-sm leading-relaxed text-ink-muted">
                    {T.availabilityHint}
                  </p>
                </div>
                <MapPin className="h-5 w-5 text-brand" aria-hidden="true" />
              </div>
              <div className="mt-6 grid gap-2 sm:grid-cols-3">
                {(Object.keys(availabilityLabels(T)) as StudioProfile["availability"][]).map(
                  (value) => (
                    <button
                      key={value}
                      type="button"
                      className={`min-h-12 rounded-xl border px-3 text-start text-sm transition-colors ${draft?.availability === value ? "border-brand bg-brand/10 text-ink" : "border-line text-ink-muted hover:border-line-strong"}`}
                      onClick={() => {
                        haptic.select();
                        setDraft((current) =>
                          current ? { ...current, availability: value } : current,
                        );
                      }}
                      aria-pressed={draft?.availability === value}
                    >
                      <span className="flex items-center gap-2">
                        <span
                          className={`h-2 w-2 rounded-full ${value === "available" ? "bg-emerald-500" : value === "limited" ? "bg-amber-500" : "bg-rose-500"}`}
                        />
                        {availabilityLabels(T)[value]}
                      </span>
                    </button>
                  ),
                )}
              </div>
              <label className="mt-6 flex items-start gap-3 border-t border-line pt-5">
                <input
                  type="checkbox"
                  checked={draft?.travelAvailable ?? false}
                  onChange={(event) =>
                    setDraft((current) =>
                      current ? { ...current, travelAvailable: event.target.checked } : current,
                    )
                  }
                  className="mt-1 h-4 w-4 accent-[var(--brand)]"
                />
                <span>
                  <span className="block text-sm text-ink">{T.travel}</span>
                  <span className="mt-1 block text-xs leading-relaxed text-ink-muted">
                    {T.travelHint}
                  </span>
                </span>
              </label>

              <div className="mt-7 border-t border-line pt-5">
                <h3 className="text-sm font-medium text-ink">{T.cities}</h3>
                <p className="mt-1 text-xs leading-relaxed text-ink-muted">{T.citiesHint}</p>
                <div className="mt-4 grid gap-2 sm:grid-cols-2">
                  {CITIES.map((city) => {
                    const selected = citySet.has(city.slug);
                    const primary = draft?.locations.find(
                      (location) => location.citySlug === city.slug,
                    )?.primary;
                    return (
                      <div
                        key={city.slug}
                        className={`flex items-center gap-2 rounded-xl border p-3 ${selected ? "border-brand/60 bg-brand/5" : "border-line"}`}
                      >
                        <button
                          type="button"
                          className="flex min-w-0 flex-1 items-center gap-2 text-start text-sm text-ink"
                          onClick={() => toggleCity(city.slug)}
                          aria-pressed={selected}
                        >
                          <span
                            className={`grid h-5 w-5 shrink-0 place-items-center rounded-md border ${selected ? "border-brand bg-brand text-paper" : "border-line-strong"}`}
                          >
                            {selected && <Check className="h-3.5 w-3.5" aria-hidden="true" />}
                          </span>
                          <span className="truncate">{cityName(city.slug, locale)}</span>
                        </button>
                        {selected && (
                          <button
                            type="button"
                            className={`shrink-0 text-[11px] uppercase tracking-[0.08em] ${primary ? "text-brand" : "text-ink-muted hover:text-ink"}`}
                            onClick={() => setPrimary(city.slug)}
                            aria-pressed={primary}
                          >
                            {primary ? `✓ ${T.primary}` : T.primary}
                          </button>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
              <button
                type="button"
                className="btn-primary mt-7"
                disabled={!canEdit || saveProfile.isPending}
                onClick={() => saveProfile.mutate()}
              >
                <Save className="h-4 w-4" aria-hidden="true" />{" "}
                {saveProfile.isPending ? "…" : T.save}
              </button>
            </section>

            <section
              className="border border-line rounded-2xl bg-paper-2/30 p-5 md:p-7"
              aria-labelledby="studio-calendar"
            >
              <div className="flex items-start justify-between gap-4">
                <div>
                  <p className="meta text-ink-muted">02</p>
                  <h2 id="studio-calendar" className="mt-2 display-sm text-ink">
                    {T.calendar}
                  </h2>
                  <p className="mt-2 text-sm leading-relaxed text-ink-muted">{T.calendarHint}</p>
                </div>
                <CalendarDays className="h-5 w-5 text-brand" aria-hidden="true" />
              </div>
              <div className="mt-6 grid grid-cols-3 gap-2 sm:grid-cols-4 md:grid-cols-5">
                {days.map((day) => {
                  const isBusy = busy.has(day);
                  return (
                    <button
                      type="button"
                      key={day}
                      onClick={() => {
                        haptic.select();
                        setBusy((current) => {
                          const next = new Set(current);
                          if (next.has(day)) next.delete(day);
                          else next.add(day);
                          return next;
                        });
                      }}
                      aria-pressed={isBusy}
                      className={`min-h-16 rounded-xl border p-2 text-start transition-colors ${isBusy ? "border-rose-400/60 bg-rose-400/10" : "border-line hover:border-line-strong"}`}
                    >
                      <span className="block text-[11px] text-ink-muted">
                        {formatDay(day, locale, true)}
                      </span>
                      <span
                        className={`mt-1 block text-sm ${isBusy ? "text-rose-700" : "text-ink"}`}
                      >
                        {isBusy ? T.busy : T.free}
                      </span>
                    </button>
                  );
                })}
              </div>
              <button
                type="button"
                className="btn-secondary mt-7"
                disabled={saveBusy.isPending}
                onClick={() => saveBusy.mutate()}
              >
                <Save className="h-4 w-4" aria-hidden="true" />{" "}
                {saveBusy.isPending ? "…" : T.saveCalendar}
              </button>
            </section>

            <section
              className="border border-line rounded-2xl bg-paper-2/30 p-5 md:p-7"
              aria-labelledby="studio-photos"
            >
              <div className="flex items-start justify-between gap-4">
                <div>
                  <p className="meta text-ink-muted">03</p>
                  <h2 id="studio-photos" className="mt-2 display-sm text-ink">
                    {T.photos}
                  </h2>
                  <p className="mt-2 text-sm leading-relaxed text-ink-muted">{T.photosHint}</p>
                </div>
                <ImagePlus className="h-5 w-5 text-brand" aria-hidden="true" />
              </div>
              <input
                ref={uploadRef}
                type="file"
                accept="image/jpeg,image/png,image/webp"
                className="sr-only"
                onChange={(event) => {
                  const file = event.target.files?.[0];
                  event.currentTarget.value = "";
                  if (file) upload.mutate(file);
                }}
              />
              <button
                type="button"
                className="btn-secondary mt-6"
                disabled={upload.isPending || pendingCount >= details.maxPendingPhotos}
                onClick={() => uploadRef.current?.click()}
              >
                <ImagePlus className="h-4 w-4" aria-hidden="true" />{" "}
                {upload.isPending ? "…" : T.addPhoto}
              </button>
              <div className="mt-6 space-y-2">
                {details.photos.length === 0 ? (
                  <p className="text-sm text-ink-muted">—</p>
                ) : (
                  details.photos.map((photo) => (
                    <div
                      key={photo.id}
                      className="flex items-center justify-between gap-3 border border-line rounded-xl p-3 text-sm"
                    >
                      <span className="flex min-w-0 items-center gap-2 text-ink">
                        <span
                          className={`h-2 w-2 shrink-0 rounded-full ${photo.status === "approved" ? "bg-emerald-500" : photo.status === "rejected" ? "bg-rose-500" : "bg-amber-500"}`}
                        />
                        <span className="truncate">
                          {photo.status === "pending"
                            ? T.photoPending
                            : photo.status === "approved"
                              ? T.photoApproved
                              : T.photoRejected}
                        </span>
                      </span>
                      <span className="shrink-0 text-xs text-ink-muted">
                        {formatDay(photo.reviewedAt ?? photo.createdAt, locale)}
                      </span>
                    </div>
                  ))
                )}
              </div>
            </section>

            <section
              className="border border-line rounded-2xl bg-paper-2/30 p-5 md:p-7"
              aria-labelledby="studio-chats"
            >
              <div className="flex items-start justify-between gap-4">
                <div>
                  <p className="meta text-ink-muted">04</p>
                  <h2 id="studio-chats" className="mt-2 display-sm text-ink">
                    {T.chats}
                  </h2>
                  <p className="mt-2 text-sm leading-relaxed text-ink-muted">{T.chatsHint}</p>
                </div>
                <Users className="h-5 w-5 text-brand" aria-hidden="true" />
              </div>
              <div className="mt-6 divide-y divide-line border-y border-line">
                {details.chats.length === 0 ? (
                  <p className="py-5 text-sm text-ink-muted">—</p>
                ) : (
                  details.chats.map((chat) => (
                    <div key={chat.id} className="py-4">
                      <div className="flex items-start justify-between gap-3">
                        <div className="min-w-0">
                          <Link
                            to="/chats/$id"
                            params={{ id: chat.id }}
                            className="text-sm text-ink hover:underline"
                          >
                            {chat.alias}
                          </Link>
                          <p className="mt-1 text-xs text-ink-muted">
                            {chat.status === "blocked"
                              ? T.blocked
                              : chat.status === "closed"
                                ? T.closed
                                : chat.verifiedGuest
                                  ? T.verifiedGuest
                                  : formatDay(chat.lastAt, locale)}
                          </p>
                        </div>
                        <Link
                          to="/chats/$id"
                          params={{ id: chat.id }}
                          className="btn-ghost btn-compact shrink-0"
                        >
                          {T.openChat}
                        </Link>
                      </div>
                      <div className="mt-3 flex flex-wrap gap-2">
                        {chat.status !== "closed" && (
                          <button
                            type="button"
                            className="chip [--chip-h:2.1rem] inline-flex items-center gap-1.5"
                            disabled={chatAction.isPending}
                            onClick={() => {
                              if (chat.status === "blocked")
                                chatAction.mutate({ chatId: chat.id, action: "unblock" });
                              else
                                void confirmAction(T.blockConfirm).then(
                                  (ok) =>
                                    ok && chatAction.mutate({ chatId: chat.id, action: "block" }),
                                );
                            }}
                          >
                            <Ban className="h-3.5 w-3.5" aria-hidden="true" />{" "}
                            {chat.status === "blocked" ? T.unblock : T.block}
                          </button>
                        )}
                        <button
                          type="button"
                          className="chip [--chip-h:2.1rem] inline-flex items-center gap-1.5"
                          disabled={chatAction.isPending}
                          onClick={() =>
                            void confirmAction(T.reportConfirm).then(
                              (ok) =>
                                ok && chatAction.mutate({ chatId: chat.id, action: "report" }),
                            )
                          }
                        >
                          <Flag className="h-3.5 w-3.5" aria-hidden="true" /> {T.report}
                        </button>
                      </div>
                    </div>
                  ))
                )}
              </div>
            </section>

            <section
              className="border border-line rounded-2xl bg-paper-2/30 p-5 md:p-7 xl:col-span-2"
              aria-labelledby="studio-audit"
            >
              <div className="flex items-start justify-between gap-4">
                <div>
                  <p className="meta text-ink-muted">05</p>
                  <h2 id="studio-audit" className="mt-2 display-sm text-ink">
                    {T.audit}
                  </h2>
                  <p className="mt-2 text-sm leading-relaxed text-ink-muted">{T.auditHint}</p>
                </div>
                <Clock3 className="h-5 w-5 text-brand" aria-hidden="true" />
              </div>
              <div className="mt-6 grid gap-2 md:grid-cols-2">
                {details.audit.length === 0 ? (
                  <p className="text-sm text-ink-muted">—</p>
                ) : (
                  details.audit.map((event) => (
                    <div key={event.id} className="border border-line rounded-xl p-3">
                      <div className="flex items-start justify-between gap-3">
                        <p className="text-sm text-ink">{auditTitle(event.event, T)}</p>
                        <time className="shrink-0 text-xs text-ink-muted">
                          {formatDay(event.createdAt, locale)}
                        </time>
                      </div>
                      <p className="mt-1 text-xs text-ink-muted">
                        {T.changedBy} {event.actor}
                      </p>
                      <p className="mt-2 text-xs leading-relaxed text-ink-muted">
                        {auditDetail(event, T)}
                      </p>
                    </div>
                  ))
                )}
              </div>
            </section>
          </div>
        </>
      )}
    </section>
  );
}

function auditTitle(event: string, T: Copy) {
  if (event === "studio.profile_updated") return T.profileUpdated;
  if (event === "studio.availability_updated") return T.availabilityUpdated;
  if (event === "studio.photo_submitted") return T.photoSubmitted;
  if (event === "studio.photo_reviewed") return T.photoReviewed;
  if (event === "created") return T.created;
  return event;
}

function auditDetail(event: StudioDetails["audit"][number], T: Copy) {
  const payload = event.payload;
  if (event.event === "studio.profile_updated") {
    const cities = Array.isArray(payload.locations) ? payload.locations.length : 0;
    return `${String(payload.availability ?? "")} · ${cities} ${T.cities.toLocaleLowerCase()}`;
  }
  if (event.event === "studio.availability_updated") {
    const busy = Array.isArray(payload.busy) ? payload.busy.length : 0;
    const free = Array.isArray(payload.free) ? payload.free.length : 0;
    return `${T.busy}: ${busy} · ${T.free}: ${free}`;
  }
  if (event.event === "studio.photo_reviewed") {
    const status =
      payload.status === "approved"
        ? T.statusApproved
        : payload.status === "rejected"
          ? T.statusRejected
          : T.statusPending;
    return status;
  }
  return T.details;
}

function Loading() {
  return (
    <section className="container-narrow pt-10 md:pt-20 pb-20" role="status" aria-busy="true">
      <div className="h-4 w-36 skeleton-luxe" aria-hidden="true" />
      <div className="mt-6 h-12 w-80 max-w-full skeleton-luxe" aria-hidden="true" />
      <div className="mt-4 h-5 w-full max-w-xl skeleton-luxe" aria-hidden="true" />
      <div className="mt-12 grid gap-4 md:grid-cols-2">
        <div className="h-72 skeleton-luxe" aria-hidden="true" />
        <div className="h-72 skeleton-luxe" aria-hidden="true" />
      </div>
    </section>
  );
}
