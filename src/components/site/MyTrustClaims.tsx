import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ShieldCheck } from "lucide-react";
import { toast } from "sonner";
import { trustMyClaims, trustRequest, trustRevokeConsent } from "@/lib/trust.server";
import { useI18n } from "@/lib/i18n";
import { LOCALE_REGISTRY } from "@/lib/site";
import { confirmAction, getInitData, haptic, waitForInitData } from "@/lib/telegram";

// "My profile" → the placement owner's side of the trust review
// (src/server/trust.ts): ask a manager to review the link between this account
// and its own placement, see the decision, withdraw consent. Hidden for
// everyone who has no placement and no claim, i.e. almost all clients.

const TXT = {
  ru: {
    title: "Проверка связи с анкетой",
    intro:
      "Менеджер проверит, что анкету разместили вы сами или ваше агентство. После проверки на анкете появится отметка о проверенной связи. Документы здесь не нужны; если анкету изменят, проверка пройдёт заново.",
    consent:
      "Отправляя заявку, вы подтверждаете, что представляете эту анкету, и даёте согласие на отметку на 180 дней. Согласие можно отозвать в любой момент.",
    request: "Запросить проверку",
    requestAgain: "Запросить снова",
    revoke: "Отозвать согласие",
    revokeConfirm: "Отозвать согласие? Отметка о проверке исчезнет с анкеты.",
    none: "Не проверена",
    pending: "Заявка на проверке",
    verified: "Связь проверена",
    until: "до",
    rejected: "Не подтверждена",
    again: "Нужна повторная проверка",
    owner: "модель",
    agency: "агентство",
    manager: "менеджер агентства",
    sent: "Заявка отправлена менеджеру",
    revoked: "Согласие отозвано",
    claimed: "Эту анкету уже представляет другой аккаунт. Напишите менеджеру.",
    cooldown: "Повторная заявка возможна через 7 дней после предыдущей.",
    limit: "Слишком много заявок. Попробуйте через час.",
    underage: "Проверка доступна только для анкет 18+.",
    error: "Ошибка. Попробуйте ещё раз.",
  },
  en: {
    title: "Profile link review",
    intro:
      "A manager checks that the profile was placed by you or your agency. Once reviewed, the profile shows a reviewed-link mark. No documents are needed here; if the profile changes, it is reviewed again.",
    consent:
      "By sending a request you confirm that you represent this profile and consent to the mark for 180 days. You can withdraw consent at any time.",
    request: "Request review",
    requestAgain: "Request again",
    revoke: "Withdraw consent",
    revokeConfirm: "Withdraw consent? The review mark will be removed from the profile.",
    none: "Not reviewed",
    pending: "Review pending",
    verified: "Link reviewed",
    until: "until",
    rejected: "Not confirmed",
    again: "Review needed again",
    owner: "model",
    agency: "agency",
    manager: "agency manager",
    sent: "Request sent to a manager",
    revoked: "Consent withdrawn",
    claimed: "Another account already represents this profile. Please message a manager.",
    cooldown: "You can request again 7 days after the previous request.",
    limit: "Too many requests. Try again in an hour.",
    underage: "Review is available only for 18+ profiles.",
    error: "Something went wrong. Please try again.",
  },
  ar: {
    title: "مراجعة الصلة بالملف",
    intro:
      "يتحقق المدير من أن الملف نشرتِه بنفسك أو نشرته وكالتك. بعد المراجعة تظهر على الملف علامة مراجعة الصلة. لا حاجة إلى مستندات هنا؛ وإذا تغيّر الملف تُعاد المراجعة.",
    consent:
      "بإرسال الطلب تؤكد أنك تمثّل هذا الملف وتوافق على العلامة لمدة 180 يومًا. يمكنك سحب الموافقة في أي وقت.",
    request: "طلب المراجعة",
    requestAgain: "إعادة الطلب",
    revoke: "سحب الموافقة",
    revokeConfirm: "سحب الموافقة؟ ستُزال علامة المراجعة من الملف.",
    none: "لم تتم المراجعة",
    pending: "المراجعة قيد الانتظار",
    verified: "تمت مراجعة الصلة",
    until: "حتى",
    rejected: "لم تُؤكَّد",
    again: "المراجعة مطلوبة مجددًا",
    owner: "العارضة",
    agency: "الوكالة",
    manager: "مدير الوكالة",
    sent: "أُرسل الطلب إلى المدير",
    revoked: "تم سحب الموافقة",
    claimed: "حساب آخر يمثّل هذا الملف بالفعل. يرجى مراسلة المدير.",
    cooldown: "يمكنك إعادة الطلب بعد 7 أيام من الطلب السابق.",
    limit: "طلبات كثيرة جدًا. حاول بعد ساعة.",
    underage: "المراجعة متاحة فقط لملفات 18+.",
    error: "حدث خطأ. حاول مرة أخرى.",
  },
} as const;

const initData = async () => getInitData() || (await waitForInitData(5000));

export function MyTrustClaims() {
  const { locale } = useI18n();
  const T = TXT[locale];
  const qc = useQueryClient();
  const q = useQuery({
    queryKey: ["me-trust"],
    queryFn: async () => trustMyClaims({ data: { initData: await initData() } }),
    staleTime: 30_000,
  });
  const done = () => void qc.invalidateQueries({ queryKey: ["me-trust"] });
  const request = useMutation({
    mutationFn: async (profileId: string) =>
      trustRequest({ data: { initData: await initData(), profileId } }),
    onSuccess: (r) => {
      if (r.ok) {
        haptic.success();
        toast.success(T.sent);
      } else {
        toast.error(
          r.reason === "already_claimed"
            ? T.claimed
            : r.reason === "cooldown"
              ? T.cooldown
              : r.reason === "rate_limited"
                ? T.limit
                : r.reason === "underage"
                  ? T.underage
                  : T.error,
        );
      }
      done();
    },
    onError: () => toast.error(T.error),
  });
  const revoke = useMutation({
    mutationFn: async (profileId: string) =>
      trustRevokeConsent({ data: { initData: await initData(), profileId } }),
    onSuccess: (r) => {
      if (r.ok) toast.success(T.revoked);
      else toast.error(T.error);
      done();
    },
    onError: () => toast.error(T.error),
  });

  if (!q.data?.ok) return null;
  const { claims, profiles } = q.data;
  const ids = [
    ...new Set([...profiles.map((p) => p.profileId), ...claims.map((c) => c.profileId)]),
  ];
  if (ids.length === 0) return null;
  const busy = request.isPending || revoke.isPending;
  const date = (v: string) => new Date(v).toLocaleDateString(LOCALE_REGISTRY[locale].dateLocale);

  return (
    <div className="pt-8 mt-8 border-t border-line" data-testid="my-trust">
      <h2 className="meta text-ink-muted mb-4">{T.title}</h2>
      <p className="text-[14px] text-ink-2 leading-relaxed">{T.intro}</p>
      <ul className="mt-4 divide-y divide-line">
        {ids.map((id) => {
          const claim = claims.find((c) => c.profileId === id);
          const own = profiles.find((p) => p.profileId === id);
          const name = claim?.profileName ?? own?.profileName ?? "";
          const role = claim?.role ?? own?.roles[0] ?? null;
          const live =
            claim?.representativeStatus === "pending" || claim?.representativeStatus === "active";
          const label = !claim
            ? T.none
            : claim.representativeStatus === "pending"
              ? T.pending
              : claim.representativeStatus === "active" && claim.status === "verified"
                ? `${T.verified}${claim.validUntil ? ` ${T.until} ${date(claim.validUntil)}` : ""}`
                : claim.status === "reverification"
                  ? T.again
                  : T.rejected;
          return (
            <li key={id} className="py-3 flex flex-wrap items-center justify-between gap-3">
              <div className="min-w-0">
                <div className="text-ink truncate">
                  {name}
                  {role ? <span className="text-ink-muted"> · {T[role]}</span> : null}
                </div>
                <div className="mt-0.5 text-[13px] text-ink-muted flex items-center gap-1.5">
                  {claim?.representativeStatus === "active" && claim.status === "verified" && (
                    <ShieldCheck className="w-3.5 h-3.5 text-gold" aria-hidden="true" />
                  )}
                  {label}
                </div>
              </div>
              {live ? (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() =>
                    void confirmAction(T.revokeConfirm).then((ok) => ok && revoke.mutate(id))
                  }
                  className="btn-secondary btn-compact"
                >
                  {T.revoke}
                </button>
              ) : own ? (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => {
                    haptic.tap();
                    request.mutate(id);
                  }}
                  className="btn-primary btn-compact"
                >
                  {claim ? T.requestAgain : T.request}
                </button>
              ) : null}
            </li>
          );
        })}
      </ul>
      {profiles.length > 0 && (
        <p className="mt-3 text-[12px] text-ink-muted leading-relaxed">{T.consent}</p>
      )}
    </div>
  );
}
