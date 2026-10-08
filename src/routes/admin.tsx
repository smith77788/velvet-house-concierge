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
} from "@/lib/admin.server";
import { CITIES } from "@/lib/cities";
import { tg, useBackButton, haptic } from "@/lib/telegram";

export const Route = createFileRoute("/admin")({
  head: () => ({
    meta: [
      { title: "Admin — Velvet House" },
      { name: "robots", content: "noindex, nofollow" },
    ],
  }),
  component: AdminPage,
});

const initData = () => tg()?.initData ?? "";

function AdminPage() {
  const nav = useNavigate();
  const [tab, setTab] = useState<"profiles" | "settings">("profiles");
  useBackButton(() => nav({ to: "/" }));

  const { data: access, isLoading } = useQuery({
    queryKey: ["admin-access"],
    queryFn: () => checkAdmin({ data: { initData: initData() } }),
  });

  if (isLoading) {
    return <div className="pt-16 container-luxe text-center text-ivory/60">Проверка доступа…</div>;
  }

  if (!access?.admin) {
    return (
      <div className="pt-16 container-luxe text-center">
        <div className="serif text-3xl text-ivory mb-3">Доступ ограничен</div>
        <p className="text-sm text-ivory/60 max-w-sm mx-auto">
          Откройте приложение из Telegram под аккаунтом администратора. Убедитесь, что ваш
          Telegram ID добавлен в переменную <code className="text-gold">ADMIN_IDS</code>.
        </p>
      </div>
    );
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
