import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { toast } from "sonner";
import { Star, Eye, EyeOff, Trash2, Pencil, Save, X, Settings2, Users } from "lucide-react";
import {
  checkAdmin,
  adminListProfiles,
  adminUpdateProfile,
  adminDeleteProfile,
  adminGetSettings,
  adminSetSettings,
  type AdminProfile,
  type AdminAccess,
} from "@/lib/admin.server";
import { CITIES } from "@/lib/cities";
import { useBackButton, haptic, getInitData, waitForInitData, launchContext } from "@/lib/telegram";

export const Route = createFileRoute("/admin")({
  head: () => ({
    meta: [
      { title: "Admin — Velvet House" },
      { name: "robots", content: "noindex, nofollow" },
    ],
  }),
  component: AdminPage,
});

const initData = () => getInitData();

type LaunchCtx = ReturnType<typeof launchContext>;
type AccessView = AdminAccess & { launch?: LaunchCtx };

/**
 * Wait for the Telegram SDK + initData before asking the server, so a slow
 * telegram-web-app.js never produces a false "access denied".
 */
async function resolveAccess(): Promise<AccessView> {
  const data = await waitForInitData(3000);
  if (!data) {
    // Never sent to the server: nothing to verify. Explain locally.
    return {
      admin: false,
      dbReady: false,
      reason: "no_init_data",
      adminsConfigured: true,
      launch: launchContext(),
    };
  }
  const res = await checkAdmin({ data: { initData: data } });
  return { ...res, launch: launchContext() };
}

function AdminPage() {
  const nav = useNavigate();
  const [tab, setTab] = useState<"profiles" | "settings">("profiles");
  useBackButton(() => nav({ to: "/" }));

  const {
    data: access,
    isLoading,
    isFetching,
    isError,
    refetch,
  } = useQuery({
    queryKey: ["admin-access"],
    queryFn: resolveAccess,
    // Only a positive answer is worth keeping; a denial is re-checked on every
    // mount and never served from cache.
    staleTime: (q) => (q.state.data?.admin ? 5 * 60_000 : 0),
    gcTime: 5 * 60_000,
    retry: false,
    refetchOnWindowFocus: (q) => !q.state.data?.admin,
  });

  const retry = () => {
    haptic.tap();
    void refetch();
  };

  if (isLoading) {
    return <div className="pt-16 container-luxe text-center text-ivory/60">Проверка доступа…</div>;
  }

  if (isError) {
    return (
      <AccessDenied
        title="Не удалось проверить доступ"
        lines={["Сервер не ответил. Проверьте соединение и попробуйте ещё раз."]}
        onRetry={retry}
        busy={isFetching}
      />
    );
  }

  if (!access?.admin) {
    const info = describeDenial(access);
    return <AccessDenied title="Доступ ограничен" lines={info.lines} code={info.code} onRetry={retry} busy={isFetching} />;
  }

  return (
    <section className="pt-6 pb-10">
      <div className="container-luxe">
        <h1 className="serif text-3xl text-ivory mb-1">Администрирование</h1>
        {!access.dbReady && (
          <p className="text-[12px] text-amber-400/90 mb-4">
            БД не подключена: задайте <code>DATABASE_URL</code> в Railway, иначе изменения не сохранятся.
          </p>
        )}

        <div className="flex gap-2 my-5">
          <TabBtn active={tab === "profiles"} onClick={() => setTab("profiles")} icon={Users} label="Анкеты" />
          <TabBtn active={tab === "settings"} onClick={() => setTab("settings")} icon={Settings2} label="Настройки" />
        </div>

        {tab === "profiles" ? <ProfilesAdmin /> : <SettingsAdmin />}
      </div>
    </section>
  );
}

function describeDenial(a: AccessView | undefined): { lines: React.ReactNode[]; code?: string } {
  if (!a || a.admin) return { lines: ["Неизвестная ошибка. Попробуйте ещё раз."] };
  const openViaBot = (
    <>
      Отправьте боту команду <code className="text-gold">/admin</code> и нажмите кнопку
      «Открыть админку» — она передаёт подписанные данные Telegram.
    </>
  );
  switch (a.reason) {
    case "no_init_data": {
      const where =
        a.launch === "no_sdk"
          ? "Telegram SDK не загрузился — страница открыта не как Mini App."
          : a.launch === "browser"
            ? "Страница открыта в обычном браузере, а не внутри Telegram."
            : "Telegram не передал данные авторизации. Так бывает, если приложение открыто по ссылке или кнопкой клавиатуры под полем ввода.";
      return {
        code: "no_init_data",
        lines: [where, <>Откройте админку через кнопку бота, а не по ссылке. {openViaBot}</>],
      };
    }
    case "bad_signature":
      return {
        code: "bad_signature",
        lines: [
          "Подпись не совпала — Mini App открыт из другого бота, чем тот, чей BOT_TOKEN задан на сервере.",
          <>
            Проверьте, что <code className="text-gold">BOT_TOKEN</code> на Railway принадлежит тому же
            боту, в котором настроен Mini App, и откройте админку командой{" "}
            <code className="text-gold">/admin</code> в этом боте.
          </>,
        ],
      };
    case "expired":
      return {
        code: "expired",
        lines: [
          `Данные авторизации устарели${a.ageHours !== undefined ? ` (${a.ageHours} ч)` : ""} — они действительны 24 часа.`,
          "Закройте Mini App полностью и откройте его заново из бота.",
          openViaBot,
        ],
      };
    case "not_admin": {
      const who = a.user
        ? `${a.user.first_name ?? "Пользователь"}${a.user.username ? ` (@${a.user.username})` : ""}`
        : "Пользователь";
      return {
        code: "not_admin",
        lines: [
          <>
            {who}, ваш Telegram ID: <code className="text-gold select-all">{a.user?.id ?? "—"}</code>
          </>,
          a.adminsConfigured ? (
            <>
              Этого ID нет в <code className="text-gold">ADMIN_IDS</code>. Если это ваш аккаунт
              владельца — добавьте его в переменную <code className="text-gold">ADMIN_IDS</code> на
              Railway (через запятую) и перезапустите сервис. Если нет — откройте приложение под
              аккаунтом администратора.
            </>
          ) : (
            <>
              Переменная <code className="text-gold">ADMIN_IDS</code> на сервере пуста или задана
              неверно. Укажите в ней этот ID на Railway и перезапустите сервис.
            </>
          ),
        ],
      };
    }
    case "no_bot_token":
      return {
        code: "no_bot_token",
        lines: [
          <>
            На сервере не задан <code className="text-gold">BOT_TOKEN</code> — проверить подпись
            Telegram невозможно. Добавьте его в переменные Railway и перезапустите сервис.
          </>,
        ],
      };
  }
}

function AccessDenied({
  title, lines, code, onRetry, busy,
}: {
  title: string;
  lines: React.ReactNode[];
  code?: string;
  onRetry: () => void;
  busy: boolean;
}) {
  return (
    <div className="pt-16 pb-10 container-luxe text-center">
      <div className="serif text-3xl text-ivory mb-4">{title}</div>
      <div className="max-w-sm mx-auto space-y-3 text-sm text-ivory/60 leading-relaxed">
        {lines.map((l, i) => (
          <p key={i}>{l}</p>
        ))}
      </div>
      <button
        onClick={onRetry}
        disabled={busy}
        className="mt-6 px-6 py-2.5 gold-border text-gold text-xs uppercase tracking-[0.2em] disabled:opacity-60"
      >
        {busy ? "Проверка…" : "Повторить"}
      </button>
      {code && (
        <div className="mt-4 text-[10px] uppercase tracking-[0.25em] text-ivory/30">
          Код: {code}
        </div>
      )}
    </div>
  );
}

function TabBtn({
  active, onClick, icon: Icon, label,
}: {
  active: boolean;
  onClick: () => void;
  icon: typeof Users;
  label: string;
}) {
  return (
    <button
      onClick={() => { haptic.tap(); onClick(); }}
      className={`flex-1 inline-flex items-center justify-center gap-2 py-2.5 text-xs uppercase tracking-[0.2em] border ${
        active ? "border-gold text-gold bg-gold/5" : "border-gold/20 text-ivory/60"
      }`}
    >
      <Icon className="w-4 h-4" /> {label}
    </button>
  );
}

function ProfilesAdmin() {
  const qc = useQueryClient();
  const { data: profiles, isLoading } = useQuery({
    queryKey: ["admin-profiles"],
    queryFn: () => adminListProfiles({ data: { initData: initData() } }),
  });
  const [editing, setEditing] = useState<string | null>(null);

  const invalidate = () => {
    qc.invalidateQueries({ queryKey: ["admin-profiles"] });
    qc.invalidateQueries({ queryKey: ["catalog"] });
  };

  const patch = useMutation({
    mutationFn: (v: { id: string; patch: Record<string, unknown> }) =>
      adminUpdateProfile({ data: { initData: initData(), id: v.id, patch: v.patch as never } }),
    onSuccess: () => { invalidate(); },
    onError: (e: unknown) => toast.error(e instanceof Error ? e.message : "Ошибка"),
  });

  const del = useMutation({
    mutationFn: (id: string) => adminDeleteProfile({ data: { initData: initData(), id } }),
    onSuccess: () => { toast.success("Удалено"); invalidate(); },
    onError: (e: unknown) => toast.error(e instanceof Error ? e.message : "Ошибка"),
  });

  if (isLoading) return <div className="text-ivory/50 text-sm py-8">Загрузка…</div>;
  if (!profiles?.length)
    return (
      <div className="py-12 text-center text-sm text-ivory/60">
        Анкет пока нет. Перешлите пост-анкету из канала боту, чтобы добавить.
      </div>
    );

  return (
    <div className="space-y-3">
      {profiles.map((p) =>
        editing === p.id ? (
          <EditCard
            key={p.id}
            profile={p}
            onCancel={() => setEditing(null)}
            onSave={(pt) => { patch.mutate({ id: p.id, patch: pt }); setEditing(null); }}
          />
        ) : (
          <div key={p.id} className="flex gap-3 p-3 bg-card gold-border">
            <div className="w-16 h-20 shrink-0 bg-onyx overflow-hidden">
              {p.cover ? (
                <img src={p.cover} alt="" className="w-full h-full object-cover" />
              ) : (
                <div className="w-full h-full grid place-items-center serif text-2xl text-gold/30">
                  {p.name[0]}
                </div>
              )}
            </div>
            <div className="flex-1 min-w-0">
              <div className="flex items-center gap-2">
                <span className="serif text-lg text-ivory truncate">{p.name}</span>
                <span className="text-ivory/50 text-sm">{p.age}</span>
                {p.featured && <Star className="w-3.5 h-3.5 text-gold" fill="currentColor" />}
              </div>
              <div className="text-[11px] text-ivory/50 mt-0.5">
                {p.city_slug} · фото: {p.photoCount} ·{" "}
                <span className={p.status === "published" ? "text-emerald-400" : "text-amber-400"}>
                  {p.status === "published" ? "виден" : "скрыт"}
                </span>
              </div>
              <div className="flex flex-wrap gap-1.5 mt-2">
                <IconBtn title="Избранное" onClick={() => patch.mutate({ id: p.id, patch: { featured: !p.featured } })}>
                  <Star className="w-3.5 h-3.5" />
                </IconBtn>
                <IconBtn
                  title={p.status === "published" ? "Скрыть" : "Показать"}
                  onClick={() => patch.mutate({ id: p.id, patch: { status: p.status === "published" ? "draft" : "published" } })}
                >
                  {p.status === "published" ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                </IconBtn>
                <IconBtn title="Изменить" onClick={() => setEditing(p.id)}>
                  <Pencil className="w-3.5 h-3.5" />
                </IconBtn>
                <IconBtn
                  title="Удалить"
                  danger
                  onClick={() => { if (confirm(`Удалить анкету «${p.name}»?`)) del.mutate(p.id); }}
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </IconBtn>
              </div>
            </div>
          </div>
        ),
      )}
    </div>
  );
}

function IconBtn({
  children, onClick, title, danger,
}: {
  children: React.ReactNode;
  onClick: () => void;
  title: string;
  danger?: boolean;
}) {
  return (
    <button
      title={title}
      onClick={() => { haptic.tap(); onClick(); }}
      className={`w-8 h-8 grid place-items-center gold-border ${
        danger ? "text-rose-400/80 hover:text-rose-400" : "text-ivory/70 hover:text-gold"
      }`}
    >
      {children}
    </button>
  );
}

function EditCard({
  profile, onSave, onCancel,
}: {
  profile: AdminProfile;
  onSave: (patch: Record<string, unknown>) => void;
  onCancel: () => void;
}) {
  const [f, setF] = useState({
    name: profile.name,
    age: profile.age,
    city_slug: profile.city_slug,
    availability: profile.availability,
    short_intro: profile.short_intro,
    bio: profile.bio,
    languages: profile.languages.join(", "),
    interests: profile.interests.join(", "),
    height_cm: profile.height_cm ?? ("" as number | ""),
  });
  const inp = "w-full px-3 py-2 bg-onyx gold-border text-ivory text-sm focus:outline-none focus:border-gold";

  return (
    <div className="p-3 bg-card gold-border space-y-2.5">
      <input className={inp} value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} placeholder="Имя" />
      <div className="grid grid-cols-2 gap-2">
        <input className={inp} type="number" value={f.age} onChange={(e) => setF({ ...f, age: Number(e.target.value) })} placeholder="Возраст" />
        <input className={inp} type="number" value={f.height_cm} onChange={(e) => setF({ ...f, height_cm: e.target.value === "" ? "" : Number(e.target.value) })} placeholder="Рост" />
      </div>
      <select className={inp} value={f.city_slug} onChange={(e) => setF({ ...f, city_slug: e.target.value })}>
        {CITIES.map((c) => (
          <option key={c.slug} value={c.slug}>{c.ru}</option>
        ))}
      </select>
      <select className={inp} value={f.availability} onChange={(e) => setF({ ...f, availability: e.target.value as AdminProfile["availability"] })}>
        <option value="available">Свободна</option>
        <option value="limited">Ограниченно</option>
        <option value="unavailable">Занята</option>
      </select>
      <input className={inp} value={f.languages} onChange={(e) => setF({ ...f, languages: e.target.value })} placeholder="Языки через запятую" />
      <input className={inp} value={f.interests} onChange={(e) => setF({ ...f, interests: e.target.value })} placeholder="Интересы через запятую" />
      <input className={inp} value={f.short_intro} onChange={(e) => setF({ ...f, short_intro: e.target.value })} placeholder="Слоган" />
      <textarea className={inp} rows={3} value={f.bio} onChange={(e) => setF({ ...f, bio: e.target.value })} placeholder="Описание" />
      <div className="flex gap-2">
        <button
          onClick={() =>
            onSave({
              name: f.name,
              age: Number(f.age),
              city_slug: f.city_slug,
              availability: f.availability,
              short_intro: f.short_intro,
              bio: f.bio,
              languages: f.languages.split(",").map((x) => x.trim()).filter(Boolean),
              interests: f.interests.split(",").map((x) => x.trim()).filter(Boolean),
              height_cm: f.height_cm === "" ? null : Number(f.height_cm),
            })
          }
          className="flex-1 inline-flex items-center justify-center gap-2 py-2.5 bg-gold text-onyx text-xs uppercase tracking-[0.2em]"
        >
          <Save className="w-4 h-4" /> Сохранить
        </button>
        <button onClick={onCancel} className="px-4 gold-border text-ivory/70 inline-flex items-center gap-2 text-xs uppercase tracking-[0.2em]">
          <X className="w-4 h-4" /> Отмена
        </button>
      </div>
    </div>
  );
}

function SettingsAdmin() {
  const qc = useQueryClient();
  const { data, isLoading } = useQuery({
    queryKey: ["admin-settings"],
    queryFn: () => adminGetSettings({ data: { initData: initData() } }),
  });
  const [form, setForm] = useState<Record<string, string> | null>(null);
  const values = form ?? {
    telegram: data?.telegram ?? "",
    whatsapp: data?.whatsapp ?? "",
    email: data?.email ?? "",
    phone: data?.phone ?? "",
    hours: data?.hours ?? "",
    auto_publish: data?.auto_publish ?? "1",
    source_channel: data?.source_channel ?? "",
  };

  const save = useMutation({
    mutationFn: () => adminSetSettings({ data: { initData: initData(), values } }),
    onSuccess: () => {
      toast.success("Сохранено");
      qc.invalidateQueries({ queryKey: ["admin-settings"] });
      qc.invalidateQueries({ queryKey: ["settings"] });
    },
    onError: (e: unknown) => toast.error(e instanceof Error ? e.message : "Ошибка"),
  });

  if (isLoading) return <div className="text-ivory/50 text-sm py-8">Загрузка…</div>;
  const inp = "w-full px-3 py-2.5 bg-card gold-border text-ivory text-sm focus:outline-none focus:border-gold";
  const fields: { key: string; label: string; ph: string }[] = [
    { key: "telegram", label: "Telegram", ph: "https://t.me/username" },
    { key: "whatsapp", label: "WhatsApp", ph: "https://wa.me/000…" },
    { key: "email", label: "Email", ph: "concierge@…" },
    { key: "phone", label: "Телефон", ph: "+000 00 000 00 00" },
    { key: "hours", label: "Часы работы", ph: "10:00 – 22:00" },
  ];

  return (
    <div className="space-y-3">
      {fields.map((fl) => (
        <div key={fl.key}>
          <label className="block text-[10px] uppercase tracking-[0.25em] text-gold mb-1.5">{fl.label}</label>
          <input
            className={inp}
            value={values[fl.key] ?? ""}
            placeholder={fl.ph}
            onChange={(e) => setForm({ ...values, [fl.key]: e.target.value })}
          />
        </div>
      ))}

      <div className="pt-2 border-t border-gold/10">
        <label className="block text-[10px] uppercase tracking-[0.25em] text-gold mb-1.5">
          Публикация анкет из бота
        </label>
        <select
          className={inp}
          value={values.auto_publish ?? "1"}
          onChange={(e) => setForm({ ...values, auto_publish: e.target.value })}
        >
          <option value="1">Публиковать сразу</option>
          <option value="0">Сохранять черновиком (модерация)</option>
        </select>
      </div>
      <div>
        <label className="block text-[10px] uppercase tracking-[0.25em] text-gold mb-1.5">
          Канал-источник (необязательно)
        </label>
        <input
          className={inp}
          value={values.source_channel ?? ""}
          placeholder="@mychannel — принимать пересылки только отсюда"
          onChange={(e) => setForm({ ...values, source_channel: e.target.value })}
        />
      </div>

      <button
        onClick={() => { haptic.tap(); save.mutate(); }}
        disabled={save.isPending}
        className="w-full py-3 bg-gold text-onyx text-xs uppercase tracking-[0.2em] disabled:opacity-60"
      >
        {save.isPending ? "Сохранение…" : "Сохранить настройки"}
      </button>
    </div>
  );
}
