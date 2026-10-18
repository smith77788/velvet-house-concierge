import { useQuery } from "@tanstack/react-query";
import { Check, ChevronDown, ShieldCheck, ShieldAlert, ShieldX } from "lucide-react";
import type { ProfileRow } from "@/lib/profiles";
import { publicTrustLabel } from "@/lib/trust-policy";
import { hasLivePassport } from "@/lib/profile-checks";
import { trustPassport } from "@/lib/trust-passport.server";
import type {
  TrustPassport as Passport,
  TrustPassportCheck,
  TrustPassportStatus,
} from "@/server/trust-passport";

type Locale = "ru" | "en" | "ar";

const COPY = {
  ru: {
    title: "Паспорт доверия",
    reviewed: "Проверено",
    valid: "Действует до",
    loading: "Загружаем актуальный статус проверки…",
    error: "Статус проверки временно недоступен",
    disclaimer: "Это сигнал о проверках, а не гарантия личности или поведения.",
    details: "Подробнее",
    short: {
      profile_relationship: "профиль",
      adult_status: "18+",
      publication_consent: "согласие",
      video_presence: "видео",
      photo_uniqueness: "фото",
    },
    checks: {
      profile_relationship: "Связь с профилем",
      adult_status: "Возраст 18+",
      publication_consent: "Согласие на публикацию",
      video_presence: "Видео-проверка",
      photo_uniqueness: "Уникальность фото",
    },
    statuses: {
      verified: "Проверено",
      partial: "Частично проверено",
      pending: "Проверка продолжается",
      expired: "Нужна свежая проверка",
      revoked: "Проверка отозвана",
      unverified: "Проверка не завершена",
      confirmed: "Подтверждено",
      unavailable: "Нет подтверждения",
    },
  },
  en: {
    title: "Trust passport",
    reviewed: "Reviewed",
    valid: "Valid until",
    loading: "Loading the current review status…",
    error: "Review status is temporarily unavailable",
    disclaimer: "This is a review signal, not a guarantee of identity or behaviour.",
    details: "Details",
    short: {
      profile_relationship: "profile",
      adult_status: "18+",
      publication_consent: "consent",
      video_presence: "video",
      photo_uniqueness: "photos",
    },
    checks: {
      profile_relationship: "Profile relationship",
      adult_status: "18+ status",
      publication_consent: "Publication consent",
      video_presence: "Video review",
      photo_uniqueness: "Photo uniqueness",
    },
    statuses: {
      verified: "Reviewed",
      partial: "Partly reviewed",
      pending: "Review in progress",
      expired: "Fresh review needed",
      revoked: "Review withdrawn",
      unverified: "Not reviewed",
      confirmed: "Confirmed",
      unavailable: "Not confirmed",
    },
  },
  ar: {
    title: "جواز الثقة",
    reviewed: "تمت المراجعة",
    valid: "صالح حتى",
    loading: "جارٍ تحميل حالة المراجعة الحالية…",
    error: "حالة المراجعة غير متاحة مؤقتًا",
    disclaimer: "هذه إشارة إلى المراجعة وليست ضمانًا للهوية أو السلوك.",
    details: "التفاصيل",
    short: {
      profile_relationship: "الملف",
      adult_status: "+18",
      publication_consent: "الموافقة",
      video_presence: "الفيديو",
      photo_uniqueness: "الصور",
    },
    checks: {
      profile_relationship: "صلة الملف",
      adult_status: "حالة +18",
      publication_consent: "الموافقة على النشر",
      video_presence: "مراجعة الفيديو",
      photo_uniqueness: "تفرد الصور",
    },
    statuses: {
      verified: "تمت المراجعة",
      partial: "مراجعة جزئية",
      pending: "المراجعة مستمرة",
      expired: "تحتاج إلى مراجعة حديثة",
      revoked: "تم سحب المراجعة",
      unverified: "لم تكتمل المراجعة",
      confirmed: "مؤكد",
      unavailable: "غير مؤكد",
    },
  },
} satisfies Record<Locale, object>;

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

const STATUS_TONE: Record<TrustPassportStatus, string> = {
  verified: "text-emerald-700",
  partial: "text-amber-700",
  pending: "text-amber-700",
  expired: "text-amber-700",
  revoked: "text-rose-700",
  unverified: "text-ink-muted",
};

function StatusIcon({ status }: { status: TrustPassportStatus }) {
  if (status === "revoked") return <ShieldX className="h-4 w-4 shrink-0" aria-hidden="true" />;
  if (status === "verified") return <ShieldCheck className="h-4 w-4 shrink-0" aria-hidden="true" />;
  return <ShieldAlert className="h-4 w-4 shrink-0" aria-hidden="true" />;
}

function CheckRow({ check, locale }: { check: TrustPassportCheck; locale: Locale }) {
  const copy = COPY[locale];
  const checked = safeDate(check.checkedAt, locale);
  const expires = safeDate(check.expiresAt, locale);
  const dates = [
    checked ? `${copy.reviewed}: ${checked}` : null,
    expires ? `${copy.valid}: ${expires}` : null,
  ]
    .filter(Boolean)
    .join(" · ");
  return (
    <li className="flex items-start justify-between gap-3 border-t border-gold-line/60 pt-2 text-[11px]">
      <span className="text-ink-muted">{copy.checks[check.kind]}</span>
      <span className="text-right">
        <span
          className={
            STATUS_TONE[
              check.status === "confirmed"
                ? "verified"
                : check.status === "unavailable"
                  ? "unverified"
                  : check.status
            ]
          }
        >
          {copy.statuses[check.status]}
        </span>
        {dates && <span className="mt-0.5 block text-ink-muted">{dates}</span>}
      </span>
    </li>
  );
}

/** One folded line (status + what is confirmed); the per-check rows on tap. */
function PassportCard({ passport, locale }: { passport: Passport; locale: Locale }) {
  const copy = COPY[locale];
  const confirmed = passport.checks.filter((check) => check.status === "confirmed");
  return (
    <details className="group mt-4 border border-gold-line bg-paper-2/70" aria-label={copy.title}>
      <summary className="flex min-h-11 cursor-pointer list-none items-start gap-3 px-4 py-3 [&::-webkit-details-marker]:hidden">
        <span className={`mt-0.5 ${STATUS_TONE[passport.status]}`}>
          <StatusIcon status={passport.status} />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block meta-xs text-ink-muted">
            {copy.title} ·{" "}
            <span className={STATUS_TONE[passport.status]}>{copy.statuses[passport.status]}</span>
          </span>
          {confirmed.length > 0 && (
            <span className="mt-1.5 flex flex-wrap gap-x-3 gap-y-1 text-[13px] text-ink">
              {confirmed.map((check) => (
                <span key={check.kind} className="inline-flex items-center gap-1">
                  <Check
                    className="h-3.5 w-3.5 text-emerald-700"
                    strokeWidth={2}
                    aria-hidden="true"
                  />
                  {copy.short[check.kind]}
                </span>
              ))}
            </span>
          )}
        </span>
        <span className="mt-0.5 inline-flex shrink-0 items-center gap-1 text-[11px] text-ink-muted">
          <span className="max-sm:sr-only">{copy.details}</span>
          <ChevronDown
            className="h-4 w-4 transition-transform duration-300 group-open:rotate-180"
            strokeWidth={1.5}
            aria-hidden="true"
          />
        </span>
      </summary>
      <div className="px-4 pb-3 ps-11">
        <ul className="space-y-2" aria-label={copy.title}>
          {passport.checks.map((check) => (
            <CheckRow key={check.kind} check={check} locale={locale} />
          ))}
        </ul>
        <p className="mt-3 text-[10px] leading-relaxed text-ink-muted">{copy.disclaimer}</p>
      </div>
    </details>
  );
}

function StateCard({ message, locale }: { message: string; locale: Locale }) {
  return (
    <aside
      className="mt-4 flex min-h-11 items-center border border-gold-line bg-paper-2/70 px-4 py-2 text-[12px] text-ink-muted"
      aria-label={COPY[locale].title}
      aria-live="polite"
    >
      {message}
    </aside>
  );
}

function isFresh(passport: Passport, maxAgeMs: number): boolean {
  const generated = Date.parse(passport.generatedAt);
  return Number.isFinite(generated) && Date.now() - generated <= maxAgeMs;
}

export function TrustPassport({ profile, locale }: { profile: ProfileRow; locale: Locale }) {
  const copy = COPY[locale];
  const live = useQuery({
    queryKey: ["trust-passport", profile.id],
    queryFn: () => trustPassport({ data: { profileId: profile.id } }),
    enabled: hasLivePassport(profile.id),
    staleTime: 0,
    gcTime: 0,
    refetchOnMount: "always",
    refetchOnWindowFocus: "always",
    refetchInterval: 30_000,
    retry: 1,
  });

  // Local/demo profiles have no server record. Keep their existing compact
  // rendering, while real UUID profiles always use the current server read.
  if (!hasLivePassport(profile.id)) {
    if (profile.trustStatus !== "verified") return null;
    const reviewed = safeDate(profile.trustReviewedAt, locale);
    const validUntil = safeDate(profile.trustValidUntil, locale);
    return (
      <aside
        className="mt-4 border border-gold-line bg-paper-2/70 px-4 py-3"
        aria-label={copy.title}
      >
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
      </aside>
    );
  }

  // Keep the last answer on screen while the 30-second refresh runs, so the
  // card does not blink into "loading" for a guest who is reading it.
  if (live.data && isFresh(live.data, 120_000)) {
    return <PassportCard passport={live.data} locale={locale} />;
  }
  // A draft or closed profile has no public passport: show nothing.
  if (live.data === null) return null;
  if (live.isError) return <StateCard message={copy.error} locale={locale} />;
  return <StateCard message={copy.loading} locale={locale} />;
}
