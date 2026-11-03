import { CHAT_TEXT } from "@/lib/chat-text";
import { plainText, readableDetail } from "@/lib/plain-text";
import { createFileRoute, Link } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { toast } from "@/lib/toast";
import {
  Check,
  ChevronDown,
  ClipboardList,
  Heart,
  History,
  KeyRound,
  LogOut,
  MessageCircle,
  Settings,
  ShieldCheck,
  UserRound,
  type LucideIcon,
} from "lucide-react";
import { useChatUnread } from "@/lib/use-chat-unread";
import { meGet, meLogin, meLogout, meUpdate, type MeState } from "@/lib/me.server";
import { rememberAdmin } from "@/lib/admin-hint";
import { MyTrustClaims } from "@/components/site/MyTrustClaims";
import { MyRequests } from "@/components/site/MyRequests";
import { ConciergeMemory } from "@/components/site/ConciergeMemory";
import { ShieldSettings } from "@/components/site/PrivacyShield";
import { SafetyCheckinPanel } from "@/components/site/SafetyCheckinPanel";
import { useI18n } from "@/lib/i18n";
import { useCatalog } from "@/lib/useCatalog";
import { adoptServerFavorites, favoriteRemoved, useFavorites } from "@/lib/favorites";
import { cityName } from "@/lib/cities";
import {
  confirmAction,
  getInitData,
  haptic,
  hapticEnabled,
  isTelegram,
  launchContext,
  openExternal,
  setHapticEnabled,
  waitForInitData,
} from "@/lib/telegram";
import { BRAND, LOCALE_REGISTRY, localeFromSearch, type LocaleCode } from "@/lib/site";
import { onRadioGroupKeyDown, radioTabIndex } from "@/lib/radio-group";
import { resetSessionQueries } from "@/lib/session-reset";
import { isForever } from "@/lib/club-access";

// "My profile": the client's own view of what we keep about them. In the Mini
// App identity comes from Telegram automatically; on the website the client
// signs in with the Telegram Login Widget.

const COMPARE_ME: Record<string, string> = {
  ru: "Сравнить",
  en: "Compare",
  ar: "قارن",
};

const COMPACT_PROFILE_KEY = "vh:preference:compact-profile";
const REDUCED_MOTION_KEY = "vh:preference:reduced-motion";

function compactProfileEnabled(): boolean {
  if (typeof window === "undefined") return false;
  try {
    return window.localStorage.getItem(COMPACT_PROFILE_KEY) === "on";
  } catch {
    return false;
  }
}

function setCompactProfileEnabled(enabled: boolean) {
  if (typeof window === "undefined") return;
  try {
    if (enabled) window.localStorage.setItem(COMPACT_PROFILE_KEY, "on");
    else window.localStorage.removeItem(COMPACT_PROFILE_KEY);
  } catch {
    /* private mode */
  }
}

function reducedMotionEnabled(): boolean {
  if (typeof window === "undefined") return false;
  try {
    const saved = window.localStorage.getItem(REDUCED_MOTION_KEY);
    if (saved === "on") return true;
    if (saved === "off") return false;
    return window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;
  } catch {
    return false;
  }
}

function setReducedMotionEnabled(enabled: boolean) {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(REDUCED_MOTION_KEY, enabled ? "on" : "off");
  } catch {
    /* private mode */
  }
}

export const Route = createFileRoute("/me")({
  head: ({ match }) => ({
    meta: [
      { title: `${TXT[localeFromSearch(match.search)].title} — ${BRAND.name}` },
      { name: "robots", content: "noindex, nofollow" },
    ],
  }),
  component: MePage,
});

const TXT = {
  ru: {
    title: "Мой профиль",
    signIn: "Войдите через Telegram, чтобы увидеть свои заявки, сохранённые анкеты и настройки.",
    tgNoData:
      "Эта кнопка открыла приложение без ваших данных Telegram, поэтому профиль не виден. Откройте его одним нажатием ниже: бот пришлёт кнопку «Мой профиль».",
    tgOpen: "Открыть мой профиль",
    tgMenuHint: "Дальше открывайте приложение кнопкой «Открыть» слева от поля ввода в чате бота.",
    widgetHint:
      "Telegram откроет окно подтверждения. Если окно не открылось, откройте профиль в приложении Telegram: команда /profile в боте.",
    noDb: "Профиль временно недоступен. Попробуйте позже.",
    loginFailed: "Не удалось войти через Telegram. Попробуйте ещё раз.",
    loginButton: "Войти через Telegram",
    requests: "Мои заявки",
    noRequests: "Заявок пока нет.",
    newRequest: "Новый запрос",
    saved: "Сохранённые анкеты",
    noSaved: "Вы ещё ничего не сохранили.",
    clearSaved: "Очистить сохранённые",
    clearSavedConfirm: "Удалить все сохранённые анкеты с этого устройства и из облака Telegram?",
    access: "Закрытый каталог",
    accessActive: "Доступ открыт до",
    accessForever: "Доступ открыт навсегда",
    forever: "навсегда",
    accessExpired: "Доступ закончился",
    accessNone: "Доступа пока нет.",
    accessScopes: "Открытые разделы",
    allCities: "Все города",
    payments: "Оплаты",
    noPayments: "Оплат не было.",
    stars: "звёзд",
    days: "дн.",
    activity: "Последние события",
    messages: "Переписка с менеджером",
    noMessages: "Переписки пока нет.",
    pendingReplies: "ожидают ответа",
    messagePlaceholder: "Напишите менеджеру…",
    sendMessage: "Отправить сообщение",
    messageSent: "Сообщение отправлено",
    messageRateLimit: "Слишком много сообщений. Попробуйте через минуту.",
    requestEvent: "Заявка",
    managerMessage: "Сообщение менеджера",
    yourMessage: "Ваше сообщение",
    starsEvent: "Оплата Stars",
    manualEvent: "Заявка на ручную оплату",
    pending: "на проверке",
    paid: "подтверждена",
    rejected: "отклонена",
    expired: "истекла",
    leadNew: "принята",
    leadWork: "в работе",
    leadDone: "завершена",
    leadLost: "не состоялась",
    unreadChats: "непрочитанных сообщений",
    replyHint: "Менеджер увидит ваше сообщение и ответит в Telegram.",
    data: "Мои данные",
    name: "Как к вам обращаться",
    phone: "Телефон",
    email: "E-mail",
    city: "Город",
    birthday: "День рождения (по желанию)",
    contact: "Как удобнее связаться",
    about: "Пожелания для консьержа",
    save: "Сохранить",
    saved_ok: "Сохранено",
    settings: "Настройки",
    profileSavedSection: "Сохранённые и история",
    profileDataSection: "Личные данные",
    profilePrivacySection: "Приватность и безопасность",
    language: "Язык",
    languageHint: "Язык интерфейса приложения",
    appearance: "Внешний вид и отклик",
    appearanceHint: "Настройте плотность профиля и отклик Telegram",
    compactProfile: "Компактный вид профиля",
    compactProfileHint: "Меньше отступов и быстрее обзор разделов",
    haptic: "Тактильный отклик",
    hapticHint: "Лёгкая вибрация при нажатиях и выборе",
    reducedMotion: "Уменьшить анимации",
    reducedMotionHint: "Меньше движения, мягче для глаз и батареи",
    notifications: "Уведомления",
    notificationsHint: "Что присылать вам в Telegram",
    notifyStatus: "Сообщать в боте о ходе моих заявок",
    notifyNews: "Присылать новости и приглашения",
    logout: "Выйти",
    status: { new: "принята", in_progress: "в работе", closed: "завершена" } as Record<
      string,
      string
    >,
    since: "С нами с",
    error: "Ошибка. Попробуйте ещё раз.",
  },
  en: {
    title: "My profile",
    signIn: "Sign in with Telegram to see your requests, saved profiles and settings.",
    tgNoData:
      "This button opened the app without your Telegram details, so your profile is hidden. Open it with one tap below: the bot will send a “My profile” button.",
    tgOpen: "Open my profile",
    tgMenuHint:
      "Next time, open the app with the “Open” button left of the message field in the bot chat.",
    widgetHint:
      "Telegram opens a confirmation window. If it does not open, open your profile in the Telegram app: the /profile command in the bot.",
    noDb: "Your profile is temporarily unavailable. Please try again later.",
    loginFailed: "Could not sign in with Telegram. Please try again.",
    loginButton: "Sign in with Telegram",
    requests: "My requests",
    noRequests: "No requests yet.",
    newRequest: "New request",
    saved: "Saved profiles",
    noSaved: "You have not saved anything yet.",
    clearSaved: "Clear saved profiles",
    clearSavedConfirm: "Remove all saved profiles from this device and Telegram Cloud?",
    access: "Private catalogue",
    accessActive: "Access open until",
    accessForever: "Access open forever",
    forever: "forever",
    accessExpired: "Access has ended",
    accessNone: "No access yet.",
    accessScopes: "Open sections",
    allCities: "All cities",
    payments: "Payments",
    noPayments: "No payments.",
    stars: "stars",
    days: "days",
    activity: "Latest activity",
    messages: "Conversation with concierge",
    noMessages: "No conversation yet.",
    pendingReplies: "awaiting a reply",
    messagePlaceholder: "Write to the concierge…",
    sendMessage: "Send message",
    messageSent: "Message sent",
    messageRateLimit: "Too many messages. Please try again in a minute.",
    requestEvent: "Request",
    managerMessage: "Manager message",
    yourMessage: "Your message",
    starsEvent: "Stars payment",
    manualEvent: "Manual payment request",
    pending: "under review",
    paid: "confirmed",
    rejected: "rejected",
    expired: "expired",
    leadNew: "received",
    leadWork: "in progress",
    leadDone: "completed",
    leadLost: "did not take place",
    unreadChats: "unread messages",
    replyHint: "The manager will see your message and reply in Telegram.",
    data: "My details",
    name: "How to address you",
    phone: "Phone",
    email: "E-mail",
    city: "City",
    birthday: "Birthday (optional)",
    contact: "Preferred contact",
    about: "Wishes for the concierge",
    save: "Save",
    saved_ok: "Saved",
    settings: "Settings",
    profileSavedSection: "Saved and history",
    profileDataSection: "Personal details",
    profilePrivacySection: "Privacy and security",
    language: "Language",
    languageHint: "App interface language",
    appearance: "Appearance and feedback",
    appearanceHint: "Adjust profile density and Telegram feedback",
    compactProfile: "Compact profile",
    compactProfileHint: "Less spacing for a faster overview",
    haptic: "Haptic feedback",
    hapticHint: "Light vibration on taps and selections",
    reducedMotion: "Reduce motion",
    reducedMotionHint: "Less movement, easier on the eyes and battery",
    notifications: "Notifications",
    notificationsHint: "What to send you in Telegram",
    notifyStatus: "Tell me in the bot how my requests are going",
    notifyNews: "Send me news and invitations",
    logout: "Sign out",
    status: { new: "received", in_progress: "in progress", closed: "completed" } as Record<
      string,
      string
    >,
    since: "With us since",
    error: "Something went wrong. Please try again.",
  },
  ar: {
    title: "ملفي",
    signIn: "سجّل الدخول عبر تيليجرام لترى طلباتك والملفات المحفوظة والإعدادات.",
    tgNoData:
      "فتح هذا الزر التطبيق دون بيانات تيليجرام الخاصة بك، لذلك ملفك غير ظاهر. افتحه بنقرة واحدة أدناه: سيرسل البوت زر «ملفي».",
    tgOpen: "افتح ملفي",
    tgMenuHint: "في المرة القادمة افتح التطبيق بزر «فتح» بجانب حقل الرسالة في محادثة البوت.",
    widgetHint:
      "سيفتح تيليجرام نافذة للتأكيد. إذا لم تُفتح، افتح ملفك في تطبيق تيليجرام: الأمر ‎/profile‎ في البوت.",
    noDb: "ملفك غير متاح مؤقتًا. يرجى المحاولة لاحقًا.",
    loginFailed: "تعذّر تسجيل الدخول عبر تيليجرام. حاول مرة أخرى.",
    loginButton: "الدخول عبر تيليجرام",
    requests: "طلباتي",
    noRequests: "لا توجد طلبات بعد.",
    newRequest: "طلب جديد",
    saved: "الملفات المحفوظة",
    noSaved: "لم تحفظ أي شيء بعد.",
    clearSaved: "مسح الملفات المحفوظة",
    clearSavedConfirm: "هل تريد حذف كل الملفات المحفوظة من هذا الجهاز وسحابة تيليجرام؟",
    access: "الكتالوج الخاص",
    accessActive: "الوصول متاح حتى",
    accessForever: "الوصول متاح للأبد",
    forever: "للأبد",
    accessExpired: "انتهى الوصول",
    accessNone: "لا يوجد وصول بعد.",
    payments: "المدفوعات",
    noPayments: "لا توجد مدفوعات.",
    stars: "نجمة",
    days: "يومًا",
    data: "بياناتي",
    name: "كيف نناديك",
    phone: "الهاتف",
    email: "البريد الإلكتروني",
    city: "المدينة",
    birthday: "تاريخ الميلاد (اختياري)",
    contact: "طريقة التواصل المفضلة",
    about: "رغباتك للكونسيرج",
    save: "حفظ",
    saved_ok: "تم الحفظ",
    settings: "الإعدادات",
    language: "اللغة",
    notifyStatus: "أخبرني في البوت بسير طلباتي",
    notifyNews: "أرسل لي الأخبار والدعوات",
    logout: "تسجيل الخروج",
    status: { new: "تم الاستلام", in_progress: "قيد التنفيذ", closed: "مكتمل" } as Record<
      string,
      string
    >,
    accessScopes: "الأقسام المفتوحة",
    allCities: "كل المدن",
    activity: "آخر النشاطات",
    messages: "المحادثة مع الكونسيرج",
    noMessages: "لا توجد محادثة بعد.",
    pendingReplies: "بانتظار الرد",
    messagePlaceholder: "اكتب إلى الكونسيرج…",
    sendMessage: "إرسال الرسالة",
    messageSent: "تم إرسال الرسالة",
    messageRateLimit: "رسائل كثيرة. يرجى المحاولة بعد دقيقة.",
    requestEvent: "طلب",
    managerMessage: "رسالة من المدير",
    yourMessage: "رسالتك",
    starsEvent: "دفع بالنجوم",
    manualEvent: "طلب دفع يدوي",
    pending: "قيد المراجعة",
    paid: "مؤكد",
    rejected: "مرفوض",
    expired: "منتهي",
    leadNew: "مستلم",
    leadWork: "قيد التنفيذ",
    leadDone: "مكتمل",
    leadLost: "لم يتم",
    unreadChats: "رسائل غير مقروءة",
    replyHint: "سيرى المدير رسالتك ويرد عليك في تيليجرام.",
    since: "معنا منذ",
    error: "حدث خطأ. يُرجى المحاولة مرة أخرى.",
    profileSavedSection: "المحفوظات والسجل",
    profileDataSection: "البيانات الشخصية",
    profilePrivacySection: "الخصوصية والأمان",
    languageHint: "لغة واجهة التطبيق",
    appearance: "المظهر والاستجابة",
    appearanceHint: "اضبط كثافة الملف واستجابة تيليجرام",
    compactProfile: "ملف شخصي مضغوط",
    compactProfileHint: "مسافات أقل لمراجعة أسرع للأقسام",
    haptic: "الاستجابة اللمسية",
    hapticHint: "اهتزاز خفيف عند النقر والاختيار",
    reducedMotion: "تقليل الحركة",
    reducedMotionHint: "حركة أقل وراحة أكبر للعين والبطارية",
    notifications: "الإشعارات",
    notificationsHint: "ما سيتم إرساله إليك في تيليجرام",
  },
};

type Signed = Extract<MeState, { signedIn: true }>;

function MePage() {
  const qc = useQueryClient();
  const { locale, t } = useI18n();
  const T = TXT[locale];

  const me = useQuery({
    queryKey: ["me"],
    queryFn: async () => {
      const res = await meGet({ data: { initData: await waitForInitData(8000) } });
      // Keeps the footer's admin shortcut in step with the server's answer.
      if (res.signedIn) rememberAdmin(!!res.staff);
      return res;
    },
    staleTime: 30_000,
    retry: 1,
  });

  return (
    <section className="container-narrow pt-8 md:pt-14 pb-16">
      <h1 className="display-md text-ink">{T.title}</h1>
      {me.isLoading && (
        <div className="mt-8 space-y-3" role="status" aria-busy="true">
          <span className="sr-only">{t("common.loading")}</span>
          <div className="h-5 w-40 skeleton-luxe" aria-hidden="true" />
          <div className="h-3 w-64 max-w-full skeleton-luxe" aria-hidden="true" />
          <div className="h-3 w-52 max-w-full skeleton-luxe" aria-hidden="true" />
        </div>
      )}
      {me.isError && !me.data && (
        <div className="mt-8 py-10 border-y border-line" role="alert">
          <p className="meta text-ink-muted">{t("error.eyebrow")}</p>
          <h2 className="display-sm text-ink mt-3">{t("error.title")}</h2>
          <p className="mt-3 text-[0.9375rem] text-ink-2 max-w-sm leading-relaxed">
            {t("error.desc")}
          </p>
          <button
            type="button"
            onClick={() => {
              haptic.tap();
              void me.refetch();
            }}
            className="btn-primary mt-8"
          >
            {t("error.retry")}
          </button>
        </div>
      )}
      {me.data && !me.data.signedIn && (
        <SignIn state={me.data} T={T} onDone={() => void resetSessionQueries(qc)} />
      )}
      {me.data?.signedIn && <Profile data={me.data} T={T} />}
      {/* Signed in, it sits inside the profile, above the danger zone. */}
      {!me.data?.signedIn && <ShieldSettings />}
    </section>
  );
}

type TelegramLoginApi = {
  auth: (
    options: { bot_id: number; request_access?: "write"; lang?: string },
    callback: (user: Record<string, unknown> | false) => void,
  ) => void;
};

const LOGIN_SCRIPT = "https://telegram.org/js/telegram-widget.js?22";

function telegramLogin(): TelegramLoginApi | null {
  const t = (window as { Telegram?: { Login?: TelegramLoginApi } }).Telegram;
  return t?.Login ?? null;
}

/**
 * Telegram's login script, loaded without widget attributes. With
 * `data-onauth` the script turns that attribute into a function through eval,
 * which our CSP (no 'unsafe-eval') blocks, so the widget never drew its button
 * and nobody could sign in on the website. `Telegram.Login.auth` opens the
 * same Telegram confirmation in a popup and needs no eval.
 */
function useTelegramLogin(enabled: boolean): boolean {
  const [ready, setReady] = useState(false);
  useEffect(() => {
    if (!enabled) return;
    if (telegramLogin()) {
      setReady(true);
      return;
    }
    let s = document.querySelector<HTMLScriptElement>(`script[src="${LOGIN_SCRIPT}"]`);
    if (!s) {
      s = document.createElement("script");
      s.async = true;
      s.src = LOGIN_SCRIPT;
      document.head.appendChild(s);
    }
    const onLoad = () => setReady(!!telegramLogin());
    s.addEventListener("load", onLoad);
    return () => s?.removeEventListener("load", onLoad);
  }, [enabled]);
  return ready;
}

function SignIn({
  state,
  T,
  onDone,
}: {
  state: Extract<MeState, { signedIn: false }>;
  T: typeof TXT.ru;
  onDone: () => void;
}) {
  const { locale } = useI18n();
  const web = typeof window !== "undefined" && !isTelegram();
  const ready = useTelegramLogin(web && !!state.botId && state.dbReady);
  const [busy, setBusy] = useState(false);

  const signIn = () => {
    const api = telegramLogin();
    if (!api || !state.botId) return;
    haptic.tap();
    setBusy(true);
    api.auth({ bot_id: state.botId, request_access: "write", lang: locale }, (user) => {
      if (!user) {
        setBusy(false);
        return;
      }
      void meLogin({ data: user as never })
        .then((r) => {
          if (r.ok) onDone();
          else toast.error(T.loginFailed);
        })
        .catch(() => toast.error(T.loginFailed))
        .finally(() => setBusy(false));
    });
  };

  if (!state.dbReady) return <p className="mt-6 text-ink-2">{T.noDb}</p>;
  // Inside Telegram but launched from a button that carries no signed data
  // (an old reply-keyboard button): the login widget cannot work here, so send
  // the guest to the bot, which answers with a signed "My profile" button.
  if (launchContext() === "telegram") {
    const bot = state.botUsername;
    return (
      <div className="mt-6 space-y-5">
        <p className="text-ink-2 leading-relaxed">{T.tgNoData}</p>
        {bot && (
          <button
            type="button"
            className="btn-primary"
            onClick={() => {
              haptic.tap();
              openExternal(`https://t.me/${bot}?start=profile`);
            }}
          >
            {T.tgOpen}
          </button>
        )}
        <p className="text-[13px] text-ink-muted">{T.tgMenuHint}</p>
      </div>
    );
  }
  return (
    <div className="mt-6 space-y-5">
      <p className="text-ink-2 leading-relaxed">{T.signIn}</p>
      {state.botId && (
        <button
          type="button"
          className="btn-primary"
          disabled={!ready || busy}
          aria-busy={busy}
          onClick={signIn}
        >
          {T.loginButton}
        </button>
      )}
      <p className="text-[13px] text-ink-muted">{T.widgetHint}</p>
    </div>
  );
}

/** Owners and managers: the way into the admin from their own profile. */
function AdminEntry({ owner }: { owner: boolean }) {
  return (
    <Link
      to="/admin"
      onClick={() => haptic.tap()}
      className="mt-6 flex items-center justify-between gap-4 rounded-2xl border border-gold-line bg-brand-tint px-5 py-4 transition-colors hover:border-brand"
    >
      <span className="min-w-0">
        <span className="flex items-center gap-2 text-ink font-medium">
          <ShieldCheck className="h-4 w-4 text-brand-2" aria-hidden="true" />
          Админка
        </span>
        <span className="mt-1 block text-[13px] text-ink-muted">
          {owner
            ? "Вы владелец: анкеты, заявки, менеджеры и настройки."
            : "Вы менеджер: разделы по выданным правам."}
        </span>
      </span>
      <span aria-hidden="true" className="text-ink-2">
        →
      </span>
    </Link>
  );
}

/** A section of the profile: its own card, so sections never run together. */
function Block({
  title,
  id,
  icon: Icon,
  accent = false,
  children,
}: {
  title: string;
  id?: string;
  icon?: LucideIcon;
  /** Gold frame for what the guest should notice first. */
  accent?: boolean;
  children: React.ReactNode;
}) {
  return (
    <section id={id} className={`me-card ${accent ? "is-accent" : ""}`}>
      <h2 className="me-card-title meta">
        {Icon && <Icon aria-hidden="true" strokeWidth={1.5} />}
        {title}
      </h2>
      {children}
    </section>
  );
}

/** A compact profile section that keeps secondary information out of the first viewport. */
function ProfileDisclosure({
  title,
  icon: Icon,
  children,
}: {
  title: string;
  icon: LucideIcon;
  children: React.ReactNode;
}) {
  return (
    <details className="me-card profile-disclosure group">
      <summary className="me-card-title meta mb-0 cursor-pointer list-none [&::-webkit-details-marker]:hidden">
        <Icon aria-hidden="true" strokeWidth={1.5} />
        <span className="min-w-0 flex-1">{title}</span>
        <ChevronDown
          className="profile-disclosure-chevron !ml-auto !w-4 !h-4 transition-transform duration-200 group-open:rotate-180"
          aria-hidden="true"
          strokeWidth={1.5}
        />
      </summary>
      <div className="mt-4">{children}</div>
    </details>
  );
}

const fmt = (v: string | null | undefined, locale: LocaleCode) =>
  v ? new Date(v).toLocaleDateString(LOCALE_REGISTRY[locale].dateLocale) : "—";

const fmtDateTime = (v: string, locale: LocaleCode) =>
  new Date(v).toLocaleString(LOCALE_REGISTRY[locale].dateLocale, {
    day: "2-digit",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  });

function Profile({ data, T }: { data: Signed; T: typeof TXT.ru }) {
  const unread = useChatUnread();
  const qc = useQueryClient();
  const { locale, setLocale } = useI18n();
  const { profiles } = useCatalog();
  const { ids: localFav, clear: clearFavorites } = useFavorites();
  const c = data.client;
  const [compactProfile, setCompactProfile] = useState(compactProfileEnabled);
  const [haptics, setHaptics] = useState(hapticEnabled);
  const [reducedMotion, setReducedMotion] = useState(reducedMotionEnabled);
  useEffect(() => adoptServerFavorites(c.favorites), [c.favorites]);
  // The card's copy may lag behind a removal made here (or "clear" just now).
  const favIds = [...new Set([...localFav, ...c.favorites.filter((id) => !favoriteRemoved(id))])];
  const favProfiles = favIds.map((id) => profiles.find((p) => p.id === id)).filter(Boolean);
  const [form, setForm] = useState({
    display_name: c.display_name,
    phone: c.phones[0] ?? "",
    email: c.emails[0] ?? "",
    city: c.city,
    preferred_contact: (c.preferred_contact || "telegram") as
      "telegram" | "whatsapp" | "phone" | "email",
    about: c.about,
    birthday: c.birthday ? new Date(c.birthday).toISOString().slice(0, 10) : "",
  });

  const update = useMutation({
    mutationFn: async (patch: Record<string, unknown>) =>
      meUpdate({
        data: { initData: getInitData() || (await waitForInitData(5000)), patch: patch as never },
      }),
    onSuccess: () => {
      haptic.success();
      toast.success(T.saved_ok);
      qc.invalidateQueries({ queryKey: ["me"] });
    },
    onError: () => toast.error(T.error),
  });
  const logout = useMutation({
    mutationFn: () => meLogout(),
    onSuccess: () => resetSessionQueries(qc),
  });
  // "Track my request" after sending one lands here: the profile loads after
  // the page, so the browser's own jump to #requests would miss it.
  useEffect(() => {
    if (window.location.hash === "#requests")
      document.getElementById("requests")?.scrollIntoView({ block: "start" });
  }, []);

  // Requests and payments; messages have their own block, not repeated here.
  const events = data.activity.filter((item) => item.kind !== "message");
  const memberActive = data.memberUntil && new Date(data.memberUntil) > new Date();
  const name = c.display_name || [c.first_name, c.last_name].filter(Boolean).join(" ");

  const activityTitle = (kind: (typeof data.activity)[number]["kind"], status: string | null) =>
    kind === "request"
      ? T.requestEvent
      : kind === "message"
        ? status === "out"
          ? T.managerMessage
          : T.yourMessage
        : kind === "stars_payment"
          ? T.starsEvent
          : T.manualEvent;

  // Readable words only: technical values ("out", "closed") are never shown.
  const STATUS: Record<string, string> = {
    pending: T.pending,
    paid: T.paid,
    rejected: T.rejected,
    expired: T.expired,
    new: T.leadNew,
    in_progress: T.leadWork,
    closed: T.leadDone,
    lost: T.leadLost,
  };
  const statusLabel = (status: string | null) => (status && STATUS[status]) || null;

  return (
    <div
      className={
        [compactProfile && "compact-profile", reducedMotion && "reduced-motion"]
          .filter(Boolean)
          .join(" ") || undefined
      }
    >
      <div className="mt-4 text-ink-2">
        {name}
        {c.tg_username ? <span className="text-ink-muted"> · @{c.tg_username}</span> : null}
        <div className="text-[13px] text-ink-muted mt-1">
          {T.since} {fmt(c.first_seen_at, locale)}
        </div>
      </div>

      {data.staff && <AdminEntry owner={data.staff.owner} />}

      <Block title={T.requests} id="requests" icon={ClipboardList}>
        {data.leads.length === 0 ? (
          <p className="text-ink-muted">{T.noRequests}</p>
        ) : (
          <MyRequests leads={data.leads} details={data.requestDetails} locale={locale} />
        )}
        <Link to="/contact" className="btn-secondary btn-compact mt-4">
          {T.newRequest}
        </Link>
      </Block>

      <Block title={CHAT_TEXT[locale].title} icon={MessageCircle} accent={unread > 0}>
        <p className="text-ink-2">{CHAT_TEXT[locale].lede}</p>
        {unread > 0 && (
          <p className="mt-3 inline-flex items-center gap-2 text-[14px] text-brand-2">
            <span className="app-chat-badge static" aria-hidden="true">
              {unread > 99 ? "99+" : unread}
            </span>
            {T.unreadChats}
          </p>
        )}
        <Link to="/chats" className="btn-secondary btn-compact mt-4 inline-flex items-center gap-2">
          <MessageCircle className="h-4 w-4" aria-hidden="true" strokeWidth={1.5} />
          {CHAT_TEXT[locale].title}
        </Link>
      </Block>

      <Block title={T.access} icon={KeyRound}>
        <p className="text-ink-2">
          {data.memberUntil
            ? memberActive
              ? isForever(data.memberUntil)
                ? T.accessForever
                : `${T.accessActive} ${fmt(data.memberUntil, locale)}`
              : T.accessExpired
            : T.accessNone}
        </p>
        {data.access.length > 0 && (
          <div className="mt-4">
            <div className="text-[13px] text-ink-muted mb-2">{T.accessScopes}</div>
            <ul className="flex flex-wrap gap-2">
              {data.access.map((grant) => (
                <li key={grant.scope} className="chip [--chip-h:2.25rem]">
                  {grant.scope === "all" ? T.allCities : cityName(grant.scope, locale)} ·{" "}
                  {isForever(grant.expires_at) ? T.forever : fmt(grant.expires_at, locale)}
                </li>
              ))}
            </ul>
          </div>
        )}
        {!memberActive && (
          <Link to="/premium" className="btn-secondary btn-compact mt-4">
            {T.access}
          </Link>
        )}
        {data.payments.length > 0 && (
          <div className="mt-4">
            <div className="text-[13px] text-ink-muted mb-2">{T.payments}</div>
            <ul className="divide-y divide-line">
              {data.payments.map((p, i) => (
                <li key={i} className="py-2 flex justify-between text-[14px] text-ink-2">
                  <span>
                    {fmt(p.created_at, locale)} · {p.days} {T.days}
                  </span>
                  <span>
                    {p.stars} {T.stars}
                    {p.status === "refunded" ? " ↩︎" : ""}
                  </span>
                </li>
              ))}
            </ul>
          </div>
        )}
        {data.manualOrders.length > 0 && (
          <div className="mt-4">
            <div className="text-[13px] text-ink-muted mb-2">{T.manualEvent}</div>
            <ul className="divide-y divide-line">
              {data.manualOrders.slice(0, 5).map((order) => (
                <li
                  key={order.id}
                  className="py-2 flex justify-between gap-3 text-[14px] text-ink-2"
                >
                  <span>
                    {order.method.toUpperCase()} · {order.amount}
                  </span>
                  <span className="text-ink-muted">{statusLabel(order.status)}</span>
                </li>
              ))}
            </ul>
          </div>
        )}
      </Block>

      <MyTrustClaims />

      <ProfileDisclosure title={T.profileSavedSection} icon={Heart}>
        <div className="me-card-title meta">{T.saved}</div>
        {favProfiles.length === 0 ? (
          <p className="text-ink-muted">{T.noSaved}</p>
        ) : (
          <ul className="flex flex-wrap gap-2">
            {favProfiles.map((p) => (
              <li key={p!.id}>
                <Link to="/profiles/$id" params={{ id: p!.id }} className="chip [--chip-h:2.5rem]">
                  {p!.name}
                </Link>
              </li>
            ))}
          </ul>
        )}
        {favProfiles.length >= 2 && (
          <Link to="/compare" className="btn-secondary btn-compact mt-4">
            {COMPARE_ME[locale] ?? COMPARE_ME.en}
          </Link>
        )}
        {favProfiles.length > 0 && (
          <button
            type="button"
            className="btn-secondary btn-compact mt-3 text-[var(--destructive)]"
            onClick={() => {
              void confirmAction(T.clearSavedConfirm).then((ok) => {
                if (!ok) return;
                clearFavorites();
                haptic.success();
              });
            }}
          >
            {T.clearSaved}
          </button>
        )}
      </ProfileDisclosure>

      {events.length > 0 && (
        <>
          <ProfileDisclosure title={T.activity} icon={History}>
            {events.length === 0 ? (
              <p className="text-ink-muted">{T.noRequests}</p>
            ) : (
              <ol className="relative ml-2 border-l border-line">
                {events.slice(0, 8).map((item) => (
                  <li key={item.id} className="relative pl-5 pb-5 last:pb-0">
                    <span className="absolute -left-[5px] top-1.5 h-2 w-2 rounded-full bg-ink" />
                    <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
                      <span className="text-[13px] uppercase tracking-[0.1em] text-ink-muted">
                        {activityTitle(item.kind, item.status)}
                      </span>
                      <time className="text-[12px] text-ink-muted" dateTime={item.created_at}>
                        {fmtDateTime(item.created_at, locale)}
                      </time>
                    </div>
                    {item.label !== activityTitle(item.kind, item.status) && (
                      <div className="mt-1 text-ink">{plainText(item.label)}</div>
                    )}
                    {(item.detail || statusLabel(item.status)) && (
                      <div className="mt-1 text-[13px] text-ink-2 leading-relaxed">
                        {[
                          item.detail && readableDetail(item.detail, locale),
                          statusLabel(item.status),
                        ]
                          .filter(Boolean)
                          .join(" · ")}
                      </div>
                    )}
                  </li>
                ))}
              </ol>
            )}
          </ProfileDisclosure>
        </>
      )}
      <ProfileDisclosure title={T.profileDataSection} icon={UserRound}>
        <div className="me-card-title meta">{T.data}</div>
        <div className="grid sm:grid-cols-2 gap-x-8 gap-y-4">
          {(
            [
              ["display_name", T.name],
              ["phone", T.phone],
              ["email", T.email],
              ["city", T.city],
            ] as const
          ).map(([k, label]) => (
            <label key={k} className="block">
              <span className="block text-[13px] text-ink-muted mb-1">{label}</span>
              <input
                value={form[k]}
                onChange={(e) => setForm({ ...form, [k]: e.target.value })}
                className="field min-h-11 py-2"
                inputMode={k === "phone" ? "tel" : k === "email" ? "email" : undefined}
              />
            </label>
          ))}
          <label className="block">
            <span className="block text-[13px] text-ink-muted mb-1">{T.birthday}</span>
            <input
              type="date"
              value={form.birthday}
              max={new Date().toISOString().slice(0, 10)}
              onChange={(e) => setForm({ ...form, birthday: e.target.value })}
              className="field min-h-11 py-2"
            />
          </label>
          <div className="sm:col-span-2">
            <span id="me-contact-label" className="block text-[13px] text-ink-muted mb-3">
              {T.contact}
            </span>
            <div
              className="flex flex-wrap gap-2"
              role="radiogroup"
              aria-labelledby="me-contact-label"
              onKeyDown={onRadioGroupKeyDown}
            >
              {(["telegram", "whatsapp", "phone", "email"] as const).map((m, i, all) => (
                <button
                  key={m}
                  type="button"
                  role="radio"
                  aria-checked={form.preferred_contact === m}
                  tabIndex={radioTabIndex(
                    form.preferred_contact === m,
                    i,
                    all.some((x) => x === form.preferred_contact),
                  )}
                  onClick={() => setForm({ ...form, preferred_contact: m })}
                  className="chip [--chip-h:2.5rem]"
                >
                  {m === "telegram"
                    ? "Telegram"
                    : m === "whatsapp"
                      ? "WhatsApp"
                      : m === "phone"
                        ? T.phone
                        : "E-mail"}
                </button>
              ))}
            </div>
          </div>
          <label className="block sm:col-span-2">
            <span className="block text-[13px] text-ink-muted mb-1">{T.about}</span>
            <textarea
              value={form.about}
              onChange={(e) => setForm({ ...form, about: e.target.value })}
              rows={3}
              className="field resize-none leading-relaxed"
            />
          </label>
        </div>
        <button
          className="btn-primary btn-compact mt-6"
          disabled={update.isPending}
          onClick={() => update.mutate({ ...form, birthday: form.birthday || null })}
        >
          {T.save}
        </button>
      </ProfileDisclosure>

      <ProfileDisclosure title={T.settings} icon={Settings}>
        <div className="space-y-5">
          <section>
            <h3 className="meta text-ink-muted mb-2">{T.language}</h3>
            <div className="profile-settings-group">
              <div className="profile-settings-row items-start gap-4">
                <div className="min-w-0">
                  <div className="text-[14px] text-ink">{T.language}</div>
                  <div className="mt-0.5 text-[13px] text-ink-muted">{T.languageHint}</div>
                </div>
                <div
                  className="flex flex-wrap justify-end gap-1.5"
                  role="radiogroup"
                  aria-label={T.language}
                  onKeyDown={onRadioGroupKeyDown}
                >
                  {(["ru", "en", "ar"] as const).map((l, i, all) => (
                    <button
                      key={l}
                      type="button"
                      role="radio"
                      aria-checked={locale === l}
                      tabIndex={radioTabIndex(
                        locale === l,
                        i,
                        all.includes(locale as (typeof all)[number]),
                      )}
                      className="chip [--chip-h:2.25rem]"
                      onClick={() => {
                        setLocale(l);
                        update.mutate({ locale: l });
                      }}
                    >
                      {l.toUpperCase()}
                    </button>
                  ))}
                </div>
              </div>
            </div>
          </section>

          <section>
            <h3 className="meta text-ink-muted mb-2">{T.appearance}</h3>
            <div className="profile-settings-group">
              <div className="profile-settings-row text-[13px] text-ink-muted">
                {T.appearanceHint}
              </div>
              <button
                type="button"
                className="profile-settings-row w-full text-start text-[14px] text-ink-2 hover:bg-paper-3"
                role="switch"
                aria-checked={compactProfile}
                onClick={() => {
                  const next = !compactProfile;
                  setCompactProfile(next);
                  setCompactProfileEnabled(next);
                  haptic.tap();
                }}
              >
                <span className="min-w-0 flex-1">
                  <span className="block">{T.compactProfile}</span>
                  <span className="mt-0.5 block text-[13px] text-ink-muted">
                    {T.compactProfileHint}
                  </span>
                </span>
                <span
                  className={`w-5 h-5 shrink-0 rounded-md border grid place-items-center ${compactProfile ? "border-brand bg-brand text-paper" : "border-line-strong"}`}
                  aria-hidden="true"
                >
                  {compactProfile && <Check className="w-3.5 h-3.5" />}
                </span>
              </button>
              <button
                type="button"
                className="profile-settings-row w-full text-start text-[14px] text-ink-2 hover:bg-paper-3"
                role="switch"
                aria-checked={haptics}
                onClick={() => {
                  const next = !haptics;
                  setHaptics(next);
                  setHapticEnabled(next);
                  if (next) haptic.tap();
                }}
              >
                <span className="min-w-0 flex-1">
                  <span className="block">{T.haptic}</span>
                  <span className="mt-0.5 block text-[13px] text-ink-muted">{T.hapticHint}</span>
                </span>
                <span
                  className={`w-5 h-5 shrink-0 rounded-md border grid place-items-center ${haptics ? "border-brand bg-brand text-paper" : "border-line-strong"}`}
                  aria-hidden="true"
                >
                  {haptics && <Check className="w-3.5 h-3.5" />}
                </span>
              </button>
              <button
                type="button"
                className="profile-settings-row w-full text-start text-[14px] text-ink-2 hover:bg-paper-3"
                role="switch"
                aria-checked={reducedMotion}
                onClick={() => {
                  const next = !reducedMotion;
                  setReducedMotion(next);
                  setReducedMotionEnabled(next);
                  haptic.tap();
                }}
              >
                <span className="min-w-0 flex-1">
                  <span className="block">{T.reducedMotion}</span>
                  <span className="mt-0.5 block text-[13px] text-ink-muted">
                    {T.reducedMotionHint}
                  </span>
                </span>
                <span
                  className={`w-5 h-5 shrink-0 rounded-md border grid place-items-center ${reducedMotion ? "border-brand bg-brand text-paper" : "border-line-strong"}`}
                  aria-hidden="true"
                >
                  {reducedMotion && <Check className="w-3.5 h-3.5" />}
                </span>
              </button>
            </div>
          </section>

          <section>
            <h3 className="meta text-ink-muted mb-2">{T.notifications}</h3>
            <div className="profile-settings-group">
              <div className="profile-settings-row text-[13px] text-ink-muted">
                {T.notificationsHint}
              </div>
              {(
                [
                  ["notify_status", T.notifyStatus],
                  ["notify_news", T.notifyNews],
                ] as const
              ).map(([k, label]) => (
                <button
                  key={k}
                  type="button"
                  onClick={() => update.mutate({ [k]: !c[k] })}
                  className="profile-settings-row w-full text-start text-[14px] text-ink-2 hover:bg-paper-3"
                  role="switch"
                  aria-checked={c[k]}
                >
                  <span className="min-w-0 flex-1">{label}</span>
                  <span
                    className={`w-5 h-5 shrink-0 rounded-md border grid place-items-center ${c[k] ? "border-brand bg-brand text-paper" : "border-line-strong"}`}
                    aria-hidden="true"
                  >
                    {c[k] && <Check className="w-3.5 h-3.5" />}
                  </span>
                </button>
              ))}
            </div>
          </section>
        </div>
      </ProfileDisclosure>

      <ProfileDisclosure title={T.profilePrivacySection} icon={ShieldCheck}>
        <ShieldSettings />
        <ConciergeMemory locale={locale} />
        <SafetyCheckinPanel locale={locale} />

        {!isTelegram() && (
          <div className="mt-6 flex flex-wrap gap-3">
            <button className="btn-secondary btn-compact" onClick={() => logout.mutate()}>
              <LogOut className="w-4 h-4" /> {T.logout}
            </button>
          </div>
        )}
      </ProfileDisclosure>
    </div>
  );
}
