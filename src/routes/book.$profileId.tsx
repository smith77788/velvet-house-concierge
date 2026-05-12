import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { motion } from "framer-motion";
import { toast } from "sonner";
import { ArrowLeft, ShieldCheck } from "lucide-react";
import { fetchProfile } from "@/lib/profiles";
import { LANGUAGES, NL_CITIES } from "@/lib/cities";
import { calcDeposit, formatEUR } from "@/lib/format";
import { bookingSchema, createBooking } from "@/lib/bookings";

export const Route = createFileRoute("/book/$profileId")({
  component: BookPage,
});

const STORAGE_KEY = "vh_booking_draft";

function BookPage() {
  const { profileId } = Route.useParams();
  const nav = useNavigate();
  const { data: profile } = useQuery({ queryKey: ["profile", profileId], queryFn: () => fetchProfile(profileId) });

  const [form, setForm] = useState({
    booking_date: "",
    city: "",
    duration_hours: 3,
    language_pref: "",
    contact_method: "whatsapp" as "whatsapp" | "telegram" | "email" | "phone",
    contact_value: "",
    notes: "",
  });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const saved = localStorage.getItem(STORAGE_KEY);
    if (saved) try { setForm({ ...form, ...JSON.parse(saved) }); } catch {}
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => {
    if (typeof window !== "undefined") localStorage.setItem(STORAGE_KEY, JSON.stringify(form));
  }, [form]);
  useEffect(() => {
    if (profile && !form.city) setForm((f) => ({ ...f, city: profile.city }));
  }, [profile]);

  const deposit = calcDeposit(form.duration_hours);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const payload = {
      profile_id: profileId,
      ...form,
      language_pref: form.language_pref || null,
      notes: form.notes || null,
      deposit_amount: deposit,
    };
    const result = bookingSchema.safeParse(payload);
    if (!result.success) {
      const errs: Record<string, string> = {};
      result.error.issues.forEach((i) => { errs[i.path[0] as string] = i.message; });
      setErrors(errs);
      return;
    }
    setErrors({});
    setSubmitting(true);
    try {
      const created = await createBooking(result.data);
      localStorage.removeItem(STORAGE_KEY);
      nav({ to: "/book/$profileId/pay", params: { profileId }, search: { id: created.id } });
    } catch (e: any) {
      toast.error(e?.message ?? "Не удалось создать заявку");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <section className="pt-28 md:pt-32 pb-20 min-h-screen">
      <div className="container-luxe max-w-3xl">
        <Link to="/profiles/$id" params={{ id: profileId }} className="inline-flex items-center gap-2 text-[11px] uppercase tracking-[0.25em] text-ivory/60 hover:text-gold mb-8">
          <ArrowLeft className="w-3 h-3" /> Назад к анкете
        </Link>

        <motion.div initial={{ opacity: 0, y: 20 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.7 }}>
          <div className="text-[10px] uppercase tracking-[0.35em] text-gold mb-4">— Шаг 1 из 2 · Заявка</div>
          <h1 className="serif text-4xl md:text-5xl text-ivory">Частное приглашение{profile ? `: ${profile.first_name}` : ""}</h1>
          <p className="mt-4 text-ivory/65">Заполните минимум данных. Регистрация не требуется. Консьерж свяжется в течение 30 минут.</p>
        </motion.div>

        <form onSubmit={submit} className="mt-12 grid sm:grid-cols-2 gap-5 glass p-6 md:p-10">
          <Input label="Дата встречи" type="date" required value={form.booking_date} onChange={(v) => setForm({ ...form, booking_date: v })} error={errors.booking_date} />
          <Select label="Город" value={form.city} onChange={(v) => setForm({ ...form, city: v })} options={[{value:"",label:"Выберите…"}, ...NL_CITIES.map(c => ({value:c,label:c})), {value:"Другой", label:"Другой / международный"}]} error={errors.city} />
          <Select label="Длительность" value={String(form.duration_hours)} onChange={(v) => setForm({ ...form, duration_hours: Number(v) })}
            options={[{value:"2",label:"2 часа"},{value:"3",label:"3 часа"},{value:"4",label:"4 часа"},{value:"6",label:"Вечер (6 ч)"},{value:"12",label:"Ужин + ночь"},{value:"24",label:"24 часа"},{value:48,label:"Уикенд (48 ч)"} as any]}
          />
          <Select label="Предпочтительный язык" value={form.language_pref} onChange={(v) => setForm({ ...form, language_pref: v })}
            options={[{value:"",label:"Любой"}, ...LANGUAGES.map(l=>({value:l,label:l}))]} />
          <Select label="Способ связи" value={form.contact_method} onChange={(v) => setForm({ ...form, contact_method: v as any })}
            options={[{value:"whatsapp",label:"WhatsApp"},{value:"telegram",label:"Telegram"},{value:"email",label:"Email"},{value:"phone",label:"Звонок"}]} />
          <Input label="Контакт" placeholder="@username, +31…, name@…" required value={form.contact_value} onChange={(v) => setForm({ ...form, contact_value: v })} error={errors.contact_value} />
          <div className="sm:col-span-2">
            <label className="block text-[10px] uppercase tracking-[0.25em] text-gold mb-2">Особые пожелания (опционально)</label>
            <textarea
              value={form.notes}
              onChange={(e) => setForm({ ...form, notes: e.target.value })}
              rows={3}
              className="w-full px-4 py-3 bg-card gold-border text-ivory text-sm focus:outline-none focus:border-gold"
              placeholder="Стиль одежды, ресторан, мероприятие…"
            />
          </div>

          <div className="sm:col-span-2 flex items-center justify-between gap-4 pt-4 border-t border-gold/15">
            <div>
              <div className="text-[10px] uppercase tracking-[0.25em] text-ivory/50">Депозит</div>
              <div className="serif text-3xl text-gold">{formatEUR(deposit)}</div>
            </div>
            <button
              type="submit"
              disabled={submitting}
              className="px-8 py-4 bg-gold text-onyx text-xs uppercase tracking-[0.25em] hover:bg-gold-soft disabled:opacity-60 shadow-gold-glow"
            >
              {submitting ? "Обработка…" : "Перейти к оплате →"}
            </button>
          </div>

          <p className="sm:col-span-2 text-[11px] text-ivory/40 inline-flex items-center gap-2">
            <ShieldCheck className="w-3.5 h-3.5 text-gold" /> Данные защищены SSL · конфиденциально · NDA
          </p>
        </form>
      </div>
    </section>
  );
}

function Input({ label, value, onChange, error, ...rest }: any) {
  return (
    <div>
      <label className="block text-[10px] uppercase tracking-[0.25em] text-gold mb-2">{label}</label>
      <input
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className={`w-full px-4 py-3 bg-card gold-border text-ivory text-sm focus:outline-none focus:border-gold ${error ? "border-destructive" : ""}`}
        {...rest}
      />
      {error && <p className="text-[11px] text-destructive mt-1">{error}</p>}
    </div>
  );
}
function Select({ label, value, onChange, options, error }: { label: string; value: any; onChange: (v: any) => void; options: any[]; error?: string }) {
  return (
    <div>
      <label className="block text-[10px] uppercase tracking-[0.25em] text-gold mb-2">{label}</label>
      <div className="relative">
        <select
          value={value}
          onChange={(e) => onChange(e.target.value)}
          className={`w-full appearance-none px-4 py-3 pr-9 bg-card gold-border text-ivory text-sm focus:outline-none focus:border-gold ${error ? "border-destructive" : ""}`}
        >
          {options.map((o: any) => <option key={o.value} value={o.value}>{o.label}</option>)}
        </select>
        <span className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-gold text-xs">▾</span>
      </div>
      {error && <p className="text-[11px] text-destructive mt-1">{error}</p>}
    </div>
  );
}
