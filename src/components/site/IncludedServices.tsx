import { Check, ChevronDown } from "lucide-react";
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
  className = "",
}: {
  services?: EffectiveProfileService[];
  locale: ServiceLocale;
  className?: string;
}) {
  const visible = (services ?? []).filter((service) => service.enabled && service.includedWithTime);
  if (!visible.length) return null;
  const copy = COPY[locale] ?? COPY.en;
  const titles = visible.map((service) => service.title[locale] || service.title.en);
  // Folded by default, in the same row style as the free dates above it: the
  // titles read as one line of text (not as buttons), the descriptions open
  // on tap, so the profile stays short on a phone.
  return (
    <details
      className={`profile-formats group -mt-px border-y border-line ${className}`}
      aria-labelledby="included-services-title"
    >
      <summary className="flex cursor-pointer list-none items-center justify-between gap-4 py-4 [&::-webkit-details-marker]:hidden">
        <span className="min-w-0">
          <h2 id="included-services-title" className="meta text-ink-muted">
            {copy.title}
          </h2>
          <span className="mt-1 block text-[0.9375rem] leading-snug text-ink line-clamp-2 group-open:hidden">
            {titles.join(" · ")}
          </span>
        </span>
        <ChevronDown
          className="h-5 w-5 shrink-0 text-ink-muted transition-transform duration-300 group-open:rotate-180"
          strokeWidth={1.25}
          aria-hidden="true"
        />
      </summary>
      <div className="pb-5">
        <ul className="space-y-3">
          {visible.map((service) => (
            <li key={service.slug} className="flex items-start gap-3">
              <Check
                className="mt-[3px] h-4 w-4 shrink-0 text-brand-2"
                strokeWidth={1.5}
                aria-hidden="true"
              />
              <span className="min-w-0">
                <span className="block text-[0.9375rem] text-ink">
                  {service.title[locale] || service.title.en}
                </span>
                {service.description[locale] && (
                  <span className="mt-0.5 block text-[12.5px] leading-relaxed text-ink-muted">
                    {service.description[locale]}
                  </span>
                )}
              </span>
            </li>
          ))}
        </ul>
        <p className="mt-4 text-[12px] leading-relaxed text-ink-muted">{copy.hint}</p>
      </div>
    </details>
  );
}
