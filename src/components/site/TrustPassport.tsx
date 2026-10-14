import { ShieldCheck } from "lucide-react";
import type { ProfileRow } from "@/lib/profiles";
import { publicTrustLabel } from "@/lib/trust-policy";

type Locale = "ru" | "en" | "ar";

const COPY = {
  ru: { title: "Паспорт доверия", reviewed: "Проверено", valid: "Действует до" },
  en: { title: "Trust passport", reviewed: "Reviewed", valid: "Valid until" },
  ar: { title: "جواز الثقة", reviewed: "تمت المراجعة", valid: "صالح حتى" },
} satisfies Record<Locale, Record<string, string>>;

function safeDate(value: string | null | undefined, locale: Locale): string | null {
  if (!value) return null;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  return new Intl.DateTimeFormat(locale === "ru" ? "ru-RU" : locale === "ar" ? "ar" : "en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  }).format(date);
}

export function TrustPassport({ profile, locale }: { profile: ProfileRow; locale: Locale }) {
  if (profile.trustStatus !== "verified") return null;
  const reviewed = safeDate(profile.trustReviewedAt, locale);
  const validUntil = safeDate(profile.trustValidUntil, locale);
  const copy = COPY[locale];
  return (
    <aside className="mt-4 border border-gold-line bg-paper-2/70 px-4 py-3" aria-label={copy.title}>
      <div className="flex items-start gap-3">
        <ShieldCheck
          className="mt-0.5 h-4 w-4 shrink-0 text-brand"
          strokeWidth={1.5}
          aria-hidden="true"
        />
        <div className="min-w-0">
          <p className="meta-xs text-ink-muted">{copy.title}</p>
          <p className="mt-1 text-[13px] text-ink">
            {publicTrustLabel(profile.trustStatus, profile.trustRole, locale)}
          </p>
          {(reviewed || validUntil) && (
            <p className="mt-1.5 text-[11px] leading-relaxed text-ink-muted">
              {[
                reviewed ? `${copy.reviewed}: ${reviewed}` : null,
                validUntil ? `${copy.valid}: ${validUntil}` : null,
              ]
                .filter(Boolean)
                .join(" · ")}
            </p>
          )}
        </div>
      </div>
    </aside>
  );
}
