import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { Check, LogOut, Trash2 } from "lucide-react";
import { meDelete, meGet, meLogin, meLogout, meUpdate, type MeState } from "@/lib/me.server";
import { useI18n } from "@/lib/i18n";
import { useCatalog } from "@/lib/useCatalog";
import { useFavorites } from "@/lib/favorites";
import { getInitData, haptic, isTelegram, useBackButton, waitForInitData } from "@/lib/telegram";
import { BRAND, LOCALE_REGISTRY, localeFromSearch, type LocaleCode } from "@/lib/site";

// "My profile": the client's own view of what we keep about them. In the Mini
// App identity comes from Telegram automatically; on the website the client
// signs in with the Telegram Login Widget.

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
    widgetHint:
      "Если кнопка входа не появилась, откройте профиль в приложении Telegram: команда /profile в боте.",
    noDb: "Профиль временно недоступен. Попробуйте позже.",
    requests: "Мои заявки",
    noRequests: "Заявок пока нет.",
    newRequest: "Новый запрос",
    saved: "Сохранённые анкеты",
    noSaved: "Вы ещё ничего не сохранили.",
    access: "Закрытый каталог",
    accessActive: "Доступ открыт до",
    accessExpired: "Доступ закончился",
    accessNone: "Доступа пока нет.",
    payments: "Оплаты",
    noPayments: "Оплат не было.",
    stars: "звёзд",
    days: "дн.",
    data: "Мои данные",
    name: "Как к вам обращаться",
    phone: "Телефон",
    email: "E-mail",
    city: "Город",
    contact: "Как удобнее связаться",
    about: "Пожелания для консьержа",
    save: "Сохранить",
    saved_ok: "Сохранено",
    settings: "Настройки",
    language: "Язык",
    notifyStatus: "Сообщать в боте о ходе моих заявок",
    notifyNews: "Присылать новости и приглашения",
    logout: "Выйти",
    erase: "Удалить аккаунт и все данные",
    eraseConfirm: "Удалить ваш профиль, заявки, переписку и историю? Это нельзя отменить.",
    erased: "Ваши данные удалены.",
    status: { new: "принята", in_progress: "в работе", closed: "завершена" } as Record<
      string,
      string
    >,
    since: "С нами с",
  },
  en: {
    title: "My profile",
    signIn: "Sign in with Telegram to see your requests, saved profiles and settings.",
    widgetHint:
      "If the sign-in button does not appear, open your profile in the Telegram app: the /profile command in the bot.",
    noDb: "Your profile is temporarily unavailable. Please try again later.",
    requests: "My requests",
    noRequests: "No requests yet.",
    newRequest: "New request",
    saved: "Saved profiles",
    noSaved: "You have not saved anything yet.",
    access: "Private catalogue",
    accessActive: "Access open until",
    accessExpired: "Access has ended",
    accessNone: "No access yet.",
    payments: "Payments",
    noPayments: "No payments.",
    stars: "stars",
    days: "days",
    data: "My details",
    name: "How to address you",
    phone: "Phone",
    email: "E-mail",
    city: "City",
    contact: "Preferred contact",
    about: "Wishes for the concierge",
    save: "Save",
    saved_ok: "Saved",
    settings: "Settings",
    language: "Language",
    notifyStatus: "Tell me in the bot how my requests are going",
    notifyNews: "Send me news and invitations",
    logout: "Sign out",
    erase: "Delete my account and all data",
    eraseConfirm: "Delete your profile, requests, conversation and history? This cannot be undone.",
    erased: "Your data has been deleted.",
    status: { new: "received", in_progress: "in progress", closed: "completed" } as Record<
      string,
      string
    >,
    since: "With us since",
  },
  ar: {
    title: "ملفي",
    signIn: "سجّل الدخول عبر تيليجرام لترى طلباتك والملفات المحفوظة والإعدادات.",
    widgetHint:
      "إذا لم يظهر زر تسجيل الدخول، افتح ملفك في تطبيق تيليجرام: الأمر ‎/profile‎ في البوت.",
    noDb: "ملفك غير متاح مؤقتًا. يرجى المحاولة لاحقًا.",
    requests: "طلباتي",
    noRequests: "لا توجد طلبات بعد.",
    newRequest: "طلب جديد",
    saved: "الملفات المحفوظة",
    noSaved: "لم تحفظ أي شيء بعد.",
    access: "الكتالوج الخاص",
    accessActive: "الوصول متاح حتى",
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
    contact: "طريقة التواصل المفضلة",
    about: "رغباتك للكونسيرج",
    save: "حفظ",
    saved_ok: "تم الحفظ",
    settings: "الإعدادات",
    language: "اللغة",
    notifyStatus: "أخبرني في البوت بسير طلباتي",
    notifyNews: "أرسل لي الأخبار والدعوات",
    logout: "تسجيل الخروج",
    erase: "حذف حسابي وكل بياناتي",
    eraseConfirm: "هل تريد حذف ملفك وطلباتك والمحادثة والسجل؟ لا يمكن التراجع عن ذلك.",
    erased: "تم حذف بياناتك.",
    status: { new: "تم الاستلام", in_progress: "قيد التنفيذ", closed: "مكتمل" } as Record<
      string,
      string
    >,
    since: "معنا منذ",
  },
};

type Signed = Extract<MeState, { signedIn: true }>;

declare global {
  interface Window {
    onTelegramAuth?: (user: Record<string, unknown>) => void;
  }
}

function MePage() {
  const nav = useNavigate();
  const { locale } = useI18n();
  const T = TXT[locale];
  useBackButton(() => nav({ to: "/" }));

  const me = useQuery({
    queryKey: ["me"],
    queryFn: async () => meGet({ data: { initData: await waitForInitData(2000) } }),
    staleTime: 30_000,
  });

  return (
    <section className="container-narrow pt-8 md:pt-14 pb-16">
      <h1 className="display-md text-ink">{T.title}</h1>
      {me.isLoading && <p className="mt-6 text-ink-muted">…</p>}
      {me.data && !me.data.signedIn && (
        <SignIn state={me.data} T={T} onDone={() => void me.refetch()} />
      )}
      {me.data?.signedIn && <Profile data={me.data} T={T} />}
    </section>
  );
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
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!state.botUsername || !box.current || isTelegram()) return;
    window.onTelegramAuth = (user) => {
      void meLogin({ data: user as never }).then((r) => {
        if (r.ok) onDone();
        else toast.error("Telegram");
      });
    };
    const s = document.createElement("script");
    s.async = true;
    s.src = "https://telegram.org/js/telegram-widget.js?22";
    s.setAttribute("data-telegram-login", state.botUsername);
    s.setAttribute("data-size", "large");
    s.setAttribute("data-radius", "0");
    s.setAttribute("data-onauth", "onTelegramAuth(user)");
    s.setAttribute("data-request-access", "write");
    box.current.innerHTML = "";
    box.current.appendChild(s);
  }, [state.botUsername, onDone]);

  if (!state.dbReady) return <p className="mt-6 text-ink-2">{T.noDb}</p>;
  return (
    <div className="mt-6 space-y-5">
      <p className="text-ink-2 leading-relaxed">{T.signIn}</p>
      <div ref={box} />
      <p className="text-[13px] text-ink-muted">{T.widgetHint}</p>
    </div>
  );
}

function Block({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="pt-8 mt-8 border-t border-line">
      <h2 className="meta text-ink-muted mb-4">{title}</h2>
      {children}
    </div>
  );
}

const fmt = (v: string | null | undefined, locale: LocaleCode) =>
  v ? new Date(v).toLocaleDateString(LOCALE_REGISTRY[locale].dateLocale) : "—";

function Profile({ data, T }: { data: Signed; T: typeof TXT.ru }) {
  const qc = useQueryClient();
  const { locale, setLocale } = useI18n();
  const { profiles } = useCatalog();
  const { ids: localFav } = useFavorites();
  const c = data.client;
  const favIds = [...new Set([...localFav, ...c.favorites])];
  const favProfiles = favIds.map((id) => profiles.find((p) => p.id === id)).filter(Boolean);
  const [form, setForm] = useState({
    display_name: c.display_name,
    phone: c.phones[0] ?? "",
    email: c.emails[0] ?? "",
    city: c.city,
    preferred_contact: (c.preferred_contact || "telegram") as
      "telegram" | "whatsapp" | "phone" | "email",
    about: c.about,
  });

  const update = useMutation({
    mutationFn: async (patch: Record<string, unknown>) =>
      meUpdate({ data: { initData: getInitData(), patch: patch as never } }),
    onSuccess: () => {
      haptic.success();
      toast.success(T.saved_ok);
      qc.invalidateQueries({ queryKey: ["me"] });
    },
    onError: () => toast.error("Ошибка / Error"),
  });
  const [erased, setErased] = useState(false);
  const erase = useMutation({
    mutationFn: async () => meDelete({ data: { initData: getInitData() } }),
    // No refetch: reading the profile again would start a fresh card.
    onSuccess: () => setErased(true),
    onError: () => toast.error("Ошибка / Error"),
  });
  const logout = useMutation({
    mutationFn: () => meLogout(),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["me"] }),
  });

  if (erased) return <p className="mt-6 text-ink-2">{T.erased}</p>;

  const memberActive = data.memberUntil && new Date(data.memberUntil) > new Date();
  const name = c.display_name || [c.first_name, c.last_name].filter(Boolean).join(" ");

  return (
    <div>
      <div className="mt-4 text-ink-2">
        {name}
        {c.tg_username ? <span className="text-ink-muted"> · @{c.tg_username}</span> : null}
        <div className="text-[13px] text-ink-muted mt-1">
          {T.since} {fmt(c.first_seen_at, locale)}
        </div>
      </div>

      <Block title={T.requests}>
        {data.leads.length === 0 ? (
          <p className="text-ink-muted">{T.noRequests}</p>
        ) : (
          <ul className="divide-y divide-line">
            {data.leads.map((l) => (
              <li key={l.id} className="py-3 flex justify-between gap-4">
                <div className="min-w-0">
                  <div className="text-ink truncate">{l.profile_name || l.city}</div>
                  <div className="text-[13px] text-ink-muted">
                    {[fmt(l.created_at, locale), l.date, l.duration].filter(Boolean).join(" · ")}
                  </div>
                </div>
                <span
                  className={`shrink-0 text-[12px] uppercase tracking-[0.12em] ${l.status === "closed" ? "text-ink-muted" : "text-ink"}`}
                >
                  {T.status[l.status] ?? l.status}
                </span>
              </li>
            ))}
          </ul>
        )}
        <Link to="/contact" className="btn-secondary btn-compact mt-4">
          {T.newRequest}
        </Link>
      </Block>

      <Block title={T.saved}>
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
      </Block>

      <Block title={T.access}>
        <p className="text-ink-2">
          {data.memberUntil
            ? memberActive
              ? `${T.accessActive} ${fmt(data.memberUntil, locale)}`
              : T.accessExpired
            : T.accessNone}
        </p>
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
      </Block>

      <Block title={T.data}>
        <div className="grid sm:grid-cols-2 gap-x-8 gap-y-6">
          {(
            [
              ["display_name", T.name],
              ["phone", T.phone],
              ["email", T.email],
              ["city", T.city],
            ] as const
          ).map(([k, label]) => (
            <label key={k} className="block">
              <span className="block text-[13px] text-ink-muted mb-2">{label}</span>
              <input
                value={form[k]}
                onChange={(e) => setForm({ ...form, [k]: e.target.value })}
                className="field"
                inputMode={k === "phone" ? "tel" : k === "email" ? "email" : undefined}
              />
            </label>
          ))}
          <div className="sm:col-span-2">
            <span className="block text-[13px] text-ink-muted mb-3">{T.contact}</span>
            <div className="flex flex-wrap gap-2">
              {(["telegram", "whatsapp", "phone", "email"] as const).map((m) => (
                <button
                  key={m}
                  type="button"
                  role="radio"
                  aria-checked={form.preferred_contact === m}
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
            <span className="block text-[13px] text-ink-muted mb-2">{T.about}</span>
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
          onClick={() => update.mutate(form)}
        >
          {T.save}
        </button>
      </Block>

      <Block title={T.settings}>
        <div className="space-y-4">
          <div className="flex items-center gap-3">
            <span className="text-[14px] text-ink-2 w-24">{T.language}</span>
            {(["ru", "en", "ar"] as const).map((l) => (
              <button
                key={l}
                role="radio"
                aria-checked={locale === l}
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
          {(
            [
              ["notify_status", T.notifyStatus],
              ["notify_news", T.notifyNews],
            ] as const
          ).map(([k, label]) => (
            <button
              key={k}
              onClick={() => update.mutate({ [k]: !c[k] })}
              className="flex items-center gap-3 text-left text-[14px] text-ink-2"
              role="switch"
              aria-checked={c[k]}
            >
              <span
                className={`w-5 h-5 shrink-0 border grid place-items-center ${c[k] ? "border-ink bg-ink text-paper" : "border-line-strong"}`}
              >
                {c[k] && <Check className="w-3.5 h-3.5" />}
              </span>
              {label}
            </button>
          ))}
        </div>
      </Block>

      <div className="pt-8 mt-8 border-t border-line flex flex-wrap gap-3">
        {!isTelegram() && (
          <button className="btn-secondary btn-compact" onClick={() => logout.mutate()}>
            <LogOut className="w-4 h-4" /> {T.logout}
          </button>
        )}
        <button
          className="btn-secondary btn-compact text-[var(--destructive)]"
          disabled={erase.isPending}
          onClick={() => {
            if (confirm(T.eraseConfirm)) erase.mutate();
          }}
        >
          <Trash2 className="w-4 h-4" /> {T.erase}
        </button>
      </div>
    </div>
  );
}
