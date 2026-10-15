import { useQuery } from "@tanstack/react-query";
import { adminTrustPassport } from "@/lib/trust-passport.server";
import type { TrustPassportCheckStatus, TrustPassportStatus } from "@/server/trust-passport";

const STATUS_LABEL: Record<TrustPassportStatus, string> = {
  verified: "Проверено",
  partial: "Частично проверено",
  pending: "На проверке",
  expired: "Истекло",
  revoked: "Отозвано",
  unverified: "Нет подтверждения",
};

const CHECK_LABEL: Record<string, string> = {
  profile_relationship: "Связь с профилем",
  adult_status: "Возраст 18+",
  publication_consent: "Согласие на публикацию",
  video_presence: "Видео-проверка",
  photo_uniqueness: "Уникальность фото",
};

const CHECK_STATUS: Record<TrustPassportCheckStatus, string> = {
  confirmed: "подтверждено",
  pending: "на проверке",
  expired: "истекло",
  revoked: "отозвано",
  unavailable: "нет данных",
};

function isFresh(generatedAt: string, maxAgeMs: number): boolean {
  const generated = Date.parse(generatedAt);
  return Number.isFinite(generated) && Date.now() - generated <= maxAgeMs;
}

export function TrustPassportAdminPanel({
  profileId,
  initData,
}: {
  profileId: string;
  initData: () => string;
}) {
  const passport = useQuery({
    queryKey: ["admin-trust-passport", profileId],
    queryFn: () => adminTrustPassport({ data: { profileId, initData: initData() } }),
    staleTime: 0,
    gcTime: 0,
    refetchOnMount: "always",
    refetchOnWindowFocus: "always",
    refetchInterval: 15_000,
    retry: 1,
  });

  if (passport.isLoading) {
    return <div className="text-[11px] text-ivory/50">Паспорт доверия загружается…</div>;
  }
  if (passport.isError) {
    return <div className="text-[11px] text-rose-300">Паспорт доверия временно недоступен.</div>;
  }
  if (passport.isFetching || !passport.data || !isFresh(passport.data.generatedAt, 15_000)) {
    return <div className="text-[11px] text-ivory/50">Обновляем актуальный статус…</div>;
  }

  return (
    <div
      className="rounded-xl border border-line-strong bg-paper-2/50 p-3"
      aria-label="Паспорт доверия"
    >
      <div className="flex items-center justify-between gap-3">
        <span className="text-[11px] text-ivory/55">Trust Passport</span>
        <span className="text-[11px] text-gold">{STATUS_LABEL[passport.data.status]}</span>
      </div>
      <ul className="mt-2 space-y-1.5 text-[11px] text-ivory/65">
        {passport.data.checks.map((check) => (
          <li key={check.kind} className="flex justify-between gap-3">
            <span>{CHECK_LABEL[check.kind] ?? "Проверка"}</span>
            <span>{CHECK_STATUS[check.status]}</span>
          </li>
        ))}
      </ul>
      <p className="mt-2 text-[10px] leading-relaxed text-ivory/45">
        Только статусы, даты и безопасные причины. Документы и данные проверяющего не показываются.
      </p>
    </div>
  );
}
