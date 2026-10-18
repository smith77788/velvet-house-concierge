import { ChevronDown } from "lucide-react";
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
  // Folded by default: the titles fit on one or two lines of chips, the
  // descriptions open on tap, so the profile stays short on a phone.
  return (
    <details
      className="group mt-6 rounded-2xl border border-gold/20 bg-brand-tint/20"
      aria-labelledby="included-services-title"
    >
      <summary className="flex cursor-pointer list-none items-start justify-between gap-3 p-4 [&::-webkit-details-marker]:hidden">
        <span className="min-w-0">
          <h2 id="included-services-title" className="meta-xs text-ink-muted">
            {copy.title}
          </h2>
          <span className="mt-2 flex flex-wrap gap-1.5">
            {visible.map((service) => (
              <span
                key={service.slug}
                className="chip pointer-events-none [--chip-h:1.875rem] text-[12px]"
              >
                {service.title[locale] || service.title.en}
              </span>
            ))}
          </span>
        </span>
        <ChevronDown
          className="mt-0.5 h-4 w-4 shrink-0 text-ink-muted transition-transform duration-300 group-open:rotate-180"
          strokeWidth={1.5}
          aria-hidden="true"
        />
      </summary>
      <div className="px-4 pb-4">
        <p className="text-xs leading-relaxed text-ink-muted">{copy.hint}</p>
        <ul className="mt-3 space-y-2.5">
          {visible.map((service) => (
            <li key={service.slug}>
              <p className="text-sm text-ink">{service.title[locale] || service.title.en}</p>
              {service.description[locale] && (
                <p className="mt-0.5 text-xs leading-relaxed text-ink-muted">
                  {service.description[locale]}
                </p>
              )}
            </li>
          ))}
        </ul>
      </div>
    </details>
  );
}
