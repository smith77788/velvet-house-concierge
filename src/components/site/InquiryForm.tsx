import { useState } from "react";
import { motion } from "framer-motion";
import { ShieldCheck, Check } from "lucide-react";
import { CITIES, LANGUAGES } from "@/lib/cities";
import { useI18n } from "@/lib/i18n";
import { sendInquiry, isTelegram, haptic, type InquiryPayload } from "@/lib/telegram";

type Props = { profileId?: string; profileName?: string };

const DURATIONS = ["2h", "3h", "evening", "dinner", "24h", "weekend", "travel"] as const;
const DURATION_LABEL: Record<string, { ru: string; en: string }> = {
  "2h": { ru: "2 часа", en: "2 hours" },
  "3h": { ru: "3 часа", en: "3 hours" },
  evening: { ru: "Вечер", en: "Evening" },
  dinner: { ru: "Ужин", en: "Dinner" },
  "24h": { ru: "24 часа", en: "24 hours" },
  weekend: { ru: "Уикенд", en: "Weekend" },
  travel: { ru: "Поездка", en: "Travel" },
};

export function InquiryForm({ profileId, profileName }: Props) {
  const { t, locale } = useI18n();
  const [form, setForm] = useState({
    name: "",
    city: profileId ? "" : "",
    date: "",
    duration: "",
    language: "",
    method: "telegram",
    contact: "",
    notes: "",
  });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [sent, setSent] = useState(false);
  const [busy, setBusy] = useState(false);

  const set = (k: keyof typeof form, v: string) => setForm((f) => ({ ...f, [k]: v }));

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    const errs: Record<string, string> = {};
    if (form.name.trim().length < 2) errs.name = t("form.errName");
    if (form.city.trim().length < 2) errs.city = t("form.err.city");
    if (form.contact.trim().length < 3) errs.contact = t("form.err.contact");
    setErrors(errs);
    if (Object.keys(errs).length) {
      haptic.error();
      return;
    }
    setBusy(true);
    const payload: InquiryPayload = {
      type: "inquiry",
      profileId: profileId ?? null,
      profileName: profileName ?? null,
      name: form.name.trim(),
      city: form.city.trim(),
      date: form.date || undefined,
      duration: form.duration ? DURATION_LABEL[form.duration]?.ru : undefined,
      language: form.language || undefined,
      method: form.method,
      contact: form.contact.trim(),
      notes: form.notes.trim() || undefined,
      locale,
    };
    const ok = sendInquiry(payload);
    haptic.success();
    // In Telegram, sendData closes the Mini App. Outside it we show a fallback.
    if (!ok || !isTelegram()) {
      setSent(true);
    }
    setBusy(false);
  };

  if (sent) {
    return (
      <motion.div
        initial={{ opacity: 0, y: 12 }}
        animate={{ opacity: 1, y: 0 }}
        className="glass p-8 text-center"
      >
        <div className="w-14 h-14 mx-auto grid place-items-center rounded-full bg-gold/15 text-gold mb-4">
          <Check className="w-6 h-6" />
        </div>
        <h2 className="serif text-2xl text-ivory">{t("confirm.title")}</h2>
        <p className="mt-3 text-sm text-ivory/65">{t("confirm.lede")}</p>
      </motion.div>
    );
  }

  return (
    <form onSubmit={submit} className="grid sm:grid-cols-2 gap-4 glass p-5 md:p-7">
      <Field label={t("form.name")} error={errors.name}>
        <input
          value={form.name}
          onChange={(e) => set("name", e.target.value)}
          className={inp(errors.name)}
        />
      </Field>
      <Field label={t("form.city")} error={errors.city}>
        <select
          value={form.city}
          onChange={(e) => set("city", e.target.value)}
          className={inp(errors.city)}
        >
          <option value="">—</option>
          {CITIES.map((c) => (
            <option key={c.slug} value={locale === "ru" ? c.ru : c.en}>
              {locale === "ru" ? c.ru : c.en}
            </option>
          ))}
        </select>
      </Field>
      <Field label={t("form.date")}>
        <input
          type="date"
          value={form.date}
          onChange={(e) => set("date", e.target.value)}
          className={inp()}
        />
      </Field>
      <Field label={t("form.duration")}>
        <select
          value={form.duration}
          onChange={(e) => set("duration", e.target.value)}
          className={inp()}
        >
          <option value="">—</option>
          {DURATIONS.map((d) => (
            <option key={d} value={d}>
              {locale === "ru" ? DURATION_LABEL[d].ru : DURATION_LABEL[d].en}
            </option>
          ))}
        </select>
      </Field>
      <Field label={t("form.lang")}>
        <select
          value={form.language}
          onChange={(e) => set("language", e.target.value)}
          className={inp()}
        >
          <option value="">—</option>
          {LANGUAGES.map((l) => (
            <option key={l} value={l}>
              {l}
            </option>
          ))}
        </select>
      </Field>
      <Field label={t("form.method")}>
        <select
          value={form.method}
          onChange={(e) => set("method", e.target.value)}
          className={inp()}
        >
          <option value="telegram">Telegram</option>
          <option value="whatsapp">WhatsApp</option>
          <option value="phone">{locale === "ru" ? "Звонок" : "Phone"}</option>
          <option value="email">Email</option>
        </select>
      </Field>
      <div className="sm:col-span-2">
        <Field label={t("form.contact")} error={errors.contact}>
          <input
            value={form.contact}
            onChange={(e) => set("contact", e.target.value)}
            placeholder={t("form.contactPh")}
            className={inp(errors.contact)}
          />
        </Field>
      </div>
      <div className="sm:col-span-2">
        <Field label={`${t("form.notes")} (${t("common.optional")})`}>
          <textarea
            value={form.notes}
            onChange={(e) => set("notes", e.target.value)}
            rows={3}
            placeholder={t("form.notesPh")}
            className={inp()}
          />
        </Field>
      </div>

      <button
        type="submit"
        disabled={busy}
        className="sm:col-span-2 py-4 bg-gold text-onyx text-xs uppercase tracking-[0.25em] hover:bg-gold-soft disabled:opacity-60 transition-colors shadow-gold-glow"
      >
        {busy ? t("form.sending") : t("cta.send")}
      </button>
      <p className="sm:col-span-2 text-[11px] text-ivory/40 inline-flex items-start gap-2">
        <ShieldCheck className="w-3.5 h-3.5 text-gold shrink-0 mt-0.5" /> {t("form.privacy")}
      </p>
    </form>
  );
}

const inp = (error?: string) =>
  `w-full px-3.5 py-3 bg-card gold-border text-ivory text-sm focus:outline-none focus:border-gold ${
    error ? "border-destructive" : ""
  }`;

function Field({
  label,
  error,
  children,
}: {
  label: string;
  error?: string;
  children: React.ReactNode;
}) {
  return (
    <div>
      <label className="block text-[10px] uppercase tracking-[0.25em] text-gold mb-2">
        {label}
      </label>
      {children}
      {error && <p className="text-[11px] text-destructive mt-1">{error}</p>}
    </div>
  );
}
