import type { EffectiveProfileService } from "@/lib/profile-services";
import type { ServiceLocale } from "@/lib/profile-services";

const COPY: Record<ServiceLocale, { title: string; hint: string }> = {
  ru: {
    title: "Форматы сопровождения",
    hint: "Входят в согласованное время; детали подтверждаются до заявки.",
  },
  en: {
    title: "Companion formats",
    hint: "Included in agreed companion time; details are confirmed before the request.",
  },
  ar: {
    title: "أشكال المرافقة",
    hint: "تدخل ضمن وقت المرافقة المتفق عليه؛ يتم تأكيد التفاصيل قبل الطلب.",
  },
};

export function IncludedServices({
  services,
  locale,
}: {
  services?: EffectiveProfileService[];
  locale: ServiceLocale;
}) {
  const visible = (services ?? []).filter((service) => service.enabled && service.includedWithTime);
  if (!visible.length) return null;
  const copy = COPY[locale] ?? COPY.en;
  return (
    <section
      className="mt-8 rounded-2xl border border-gold/20 bg-brand-tint/20 p-5"
      aria-labelledby="included-services-title"
    >
      <h2 id="included-services-title" className="font-serif text-xl text-ink">
        {copy.title}
      </h2>
      <p className="mt-1 text-xs leading-relaxed text-ink-muted">{copy.hint}</p>
      <ul className="mt-4 grid gap-3 sm:grid-cols-2">
        {visible.map((service) => (
          <li key={service.slug} className="rounded-xl border border-line bg-paper/40 p-3">
            <p className="text-sm font-medium text-ink">
              {service.title[locale] || service.title.en}
            </p>
            {service.description[locale] && (
              <p className="mt-1 text-xs leading-relaxed text-ink-muted">
                {service.description[locale]}
              </p>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}
