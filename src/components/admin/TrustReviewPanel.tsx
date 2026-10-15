import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Ban, CircleAlert, RotateCcw, ShieldCheck, XCircle } from "lucide-react";
import { toast } from "sonner";
import {
  adminResolveTrustReport,
  adminReviewTrust,
  adminTrustQueue,
  adminTrustReports,
} from "@/lib/trust.server";
import { TrustPassportAdminPanel } from "@/components/admin/TrustPassportAdminPanel";

type DecisionCode =
  | "manual_review"
  | "insufficient_consent"
  | "profile_not_owned"
  | "policy_concern"
  | "reverification_requested";

const DECISIONS: { value: DecisionCode; label: string }[] = [
  { value: "manual_review", label: "Ручная проверка завершена" },
  { value: "insufficient_consent", label: "Недостаточно согласия" },
  { value: "profile_not_owned", label: "Связь с профилем не подтверждена" },
  { value: "policy_concern", label: "Политика безопасности" },
  { value: "reverification_requested", label: "Нужна повторная проверка" },
];

export function TrustReviewPanel({ initData }: { initData: () => string }) {
  const qc = useQueryClient();
  const [decisionCode, setDecisionCode] = useState<DecisionCode>("manual_review");
  const queue = useQuery({
    queryKey: ["admin-trust-queue"],
    queryFn: () => adminTrustQueue({ data: { initData: initData() } }),
    staleTime: 15_000,
  });
  const reports = useQuery({
    queryKey: ["admin-trust-reports"],
    queryFn: () => adminTrustReports({ data: { initData: initData() } }),
    staleTime: 15_000,
  });
  const review = useMutation({
    mutationFn: (input: {
      profileId: string;
      decision: "verified" | "rejected" | "reverification";
    }) =>
      adminReviewTrust({
        data: { initData: initData(), ...input, decisionCode },
      }),
    onSuccess: (result) => {
      if (!result.ok) {
        toast.error(
          result.reason === "not_pending" ? "Заявка уже обработана" : "Заявка не найдена",
        );
        return;
      }
      toast.success("Решение сохранено");
      void qc.invalidateQueries({ queryKey: ["admin-trust-queue"] });
    },
    onError: () => toast.error("Не удалось сохранить решение"),
  });
  const moderateReport = useMutation({
    mutationFn: (input: { reportId: string; moderation: "dismiss" | "suspend" | "block" }) =>
      adminResolveTrustReport({
        data: {
          initData: initData(),
          ...input,
          decisionCode: "report_action",
        },
      }),
    onSuccess: (result) => {
      if (!result.ok) {
        toast.error("Жалоба уже обработана или не найдена");
        return;
      }
      toast.success("Жалоба обработана");
      void qc.invalidateQueries({ queryKey: ["admin-trust-reports"] });
      void qc.invalidateQueries({ queryKey: ["admin-trust-queue"] });
    },
    onError: () => toast.error("Не удалось обработать жалобу"),
  });

  const reportReasonLabel: Record<string, string> = {
    impersonation: "Возможная выдача себя за другого",
    no_consent: "Нет согласия на публикацию",
    misrepresentation: "Недостоверное представление",
    safety_concern: "Риск для безопасности",
    other: "Другая причина",
  };

  return (
    <div className="space-y-3">
      <div className="rounded-2xl border border-line bg-card p-3 text-[12px] text-ivory/65 leading-relaxed">
        Здесь отображаются только заявки на связь с конкретной анкетой. Telegram-вход сам по себе не
        означает проверку личности; документы, селфи и биометрия в системе не хранятся.
        <br />
        Заявки отправляют сами разместившие анкету (модель или агентство) в «Моём профиле». Жалобы
        гостей приходят через бота и разбираются во вкладке «Размещ.»; если у анкеты есть заявка или
        отметка проверки, жалоба (возраст, согласие, чужие фото) копируется и сюда — здесь снимается
        только отметка, скрыть или удалить анкету можно в «Размещ.».
      </div>
      <div className="flex items-center justify-between gap-3 text-[12px] text-ivory/60">
        <span>
          {queue.isLoading ? "Загрузка…" : `Заявок на проверке: ${queue.data?.items.length ?? 0}`}
        </span>
        <button
          type="button"
          className="text-gold disabled:opacity-50"
          disabled={queue.isFetching}
          onClick={() => void queue.refetch()}
        >
          Обновить
        </button>
      </div>
      {queue.isError ? (
        <div className="rounded-2xl border border-line bg-card p-4 text-sm text-rose-300">
          Не удалось загрузить очередь.
        </div>
      ) : queue.data?.items.length === 0 ? (
        <div className="rounded-2xl border border-line bg-card p-6 text-center text-sm text-ivory/50">
          Новых заявок нет.
        </div>
      ) : (
        queue.data?.items.map((item) => (
          <article
            key={item.profileId}
            className="rounded-2xl border border-line bg-card p-3 space-y-3"
          >
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <div className="serif text-lg text-ivory truncate">{item.profileName}</div>
                <div className="mt-1 text-[11px] text-ivory/55">
                  {item.role === "agency"
                    ? "Представитель агентства"
                    : item.role === "manager"
                      ? "Менеджер агентства"
                      : "Владелец профиля"}{" "}
                  · TG ID {item.representativeTgUserId}
                </div>
              </div>
              <span className="shrink-0 text-[0.75rem] font-medium text-gold">pending</span>
            </div>
            <div className="text-[11px] text-ivory/60">
              Заявка: {new Date(item.requestedAt).toLocaleString("ru-RU")}
            </div>
            <TrustPassportAdminPanel profileId={item.profileId} initData={initData} />
            <select
              value={decisionCode}
              onChange={(event) => setDecisionCode(event.target.value as DecisionCode)}
              className="w-full rounded-xl bg-paper-2 border border-line-strong px-3 py-2.5 text-[0.875rem] text-ink focus:outline-none focus:border-brand"
            >
              {DECISIONS.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </select>
            <div className="grid grid-cols-3 gap-1.5">
              <button
                type="button"
                className="inline-flex items-center justify-center gap-1 border border-emerald-400/40 px-2 py-2 text-[11px] text-emerald-300 disabled:opacity-50"
                disabled={review.isPending}
                onClick={() => review.mutate({ profileId: item.profileId, decision: "verified" })}
              >
                <ShieldCheck className="h-3.5 w-3.5" /> Проверить
              </button>
              <button
                type="button"
                className="inline-flex items-center justify-center gap-1 border border-rose-400/40 px-2 py-2 text-[11px] text-rose-300 disabled:opacity-50"
                disabled={review.isPending}
                onClick={() => review.mutate({ profileId: item.profileId, decision: "rejected" })}
              >
                <XCircle className="h-3.5 w-3.5" /> Отклонить
              </button>
              <button
                type="button"
                className="inline-flex items-center justify-center gap-1 border border-amber-300/40 px-2 py-2 text-[11px] text-amber-200 disabled:opacity-50"
                disabled={review.isPending}
                onClick={() =>
                  review.mutate({ profileId: item.profileId, decision: "reverification" })
                }
              >
                <RotateCcw className="h-3.5 w-3.5" /> Повторно
              </button>
            </div>
          </article>
        ))
      )}
      <div className="flex items-center justify-between gap-3 pt-3 text-[12px] text-ivory/60">
        <span>
          {reports.isLoading
            ? "Загрузка жалоб…"
            : `Открытых жалоб: ${reports.data?.reports.length ?? 0}`}
        </span>
        <button
          type="button"
          className="text-gold disabled:opacity-50"
          disabled={reports.isFetching}
          onClick={() => void reports.refetch()}
        >
          Обновить
        </button>
      </div>
      {reports.isError ? (
        <div className="rounded-2xl border border-line bg-card p-4 text-sm text-rose-300">
          Не удалось загрузить жалобы.
        </div>
      ) : reports.data?.reports.length ? (
        reports.data.reports.map((report) => (
          <article key={report.id} className="rounded-2xl border border-line bg-card p-3 space-y-3">
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <div className="serif text-lg text-ivory truncate">{report.profileName}</div>
                <div className="mt-1 text-[11px] text-ivory/55">
                  {reportReasonLabel[report.reason] ?? "Другая причина"}
                </div>
              </div>
              <CircleAlert className="h-4 w-4 shrink-0 text-amber-200" />
            </div>
            <div className="text-[11px] text-ivory/60">
              Получена: {new Date(report.createdAt).toLocaleString("ru-RU")}
            </div>
            <div className="grid grid-cols-3 gap-1.5">
              <button
                type="button"
                className="inline-flex items-center justify-center gap-1 border border-ivory/20 px-2 py-2 text-[11px] text-ivory/70 disabled:opacity-50"
                disabled={moderateReport.isPending}
                onClick={() =>
                  moderateReport.mutate({ reportId: report.id, moderation: "dismiss" })
                }
              >
                <XCircle className="h-3.5 w-3.5" /> Отклонить
              </button>
              <button
                type="button"
                className="inline-flex items-center justify-center gap-1 border border-amber-300/40 px-2 py-2 text-[11px] text-amber-200 disabled:opacity-50"
                disabled={moderateReport.isPending}
                onClick={() =>
                  moderateReport.mutate({ reportId: report.id, moderation: "suspend" })
                }
              >
                <RotateCcw className="h-3.5 w-3.5" /> Приостановить
              </button>
              <button
                type="button"
                className="inline-flex items-center justify-center gap-1 border border-rose-400/40 px-2 py-2 text-[11px] text-rose-300 disabled:opacity-50"
                disabled={moderateReport.isPending}
                onClick={() => moderateReport.mutate({ reportId: report.id, moderation: "block" })}
              >
                <Ban className="h-3.5 w-3.5" /> Заблокировать
              </button>
            </div>
          </article>
        ))
      ) : (
        <div className="rounded-2xl border border-line bg-card p-6 text-center text-sm text-ivory/50">
          Открытых жалоб нет.
        </div>
      )}
    </div>
  );
}
