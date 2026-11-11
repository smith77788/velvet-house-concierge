import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ShieldCheck } from "lucide-react";
import { toast } from "@/lib/toast";
import { trustMyClaims, trustRequest, trustRevokeConsent } from "@/lib/trust.server";
import { useI18n } from "@/lib/i18n";
import { LOCALE_REGISTRY } from "@/lib/site";
import { cityName } from "@/lib/cities";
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
    how: "Как это работает",
    all: "Все",
    needAction: "Нужно проверить",
    onReview: "На проверке",
    done: "Проверены",
    search: "Найти анкету",
    nothing: "Ничего не нашлось.",
    allVerified: "Все анкеты проверены",
    showList: "Показать список",
    hideList: "Свернуть",
    more: "Показать ещё",
    requestAll: "Запросить проверку для всех",
    revokeShort: "Отозвать",
    checkShort: "Проверить",
    sentMany: "Отправлено заявок:",
    limitMany: "Остальные можно отправить через час: не больше 5 заявок в час.",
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
    how: "How it works",
    all: "All",
    needAction: "To review",
    onReview: "Pending",
    done: "Reviewed",
    search: "Find a profile",
    nothing: "Nothing found.",
    allVerified: "All profiles are reviewed",
    showList: "Show list",
    hideList: "Collapse",
    more: "Show more",
    requestAll: "Request review for all",
    revokeShort: "Withdraw",
    checkShort: "Review",
    sentMany: "Requests sent:",
    limitMany: "Send the rest in an hour: at most 5 requests per hour.",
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
    how: "كيف يعمل ذلك",
    all: "الكل",
    needAction: "بحاجة إلى مراجعة",
    onReview: "قيد المراجعة",
    done: "تمت المراجعة",
    search: "ابحث عن ملف",
    nothing: "لم يُعثر على شيء.",
    allVerified: "تمت مراجعة جميع الملفات",
    showList: "عرض القائمة",
    hideList: "طيّ",
    more: "عرض المزيد",
    requestAll: "طلب المراجعة للجميع",
    revokeShort: "سحب",
    checkShort: "مراجعة",
    sentMany: "الطلبات المرسلة:",
    limitMany: "أرسل الباقي بعد ساعة: 5 طلبات كحد أقصى في الساعة.",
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

  const [filter, setFilter] = useState<Group | "all" | null>(null);
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState(false);
  const [limit, setLimit] = useState(PAGE);
  const [bulk, setBulk] = useState(false);

  if (!q.data?.ok) return null;
  const { claims, profiles } = q.data;
  const date = (v: string) => new Date(v).toLocaleDateString(LOCALE_REGISTRY[locale].dateLocale);
  const items: Item[] = [
    ...new Set([...profiles.map((p) => p.profileId), ...claims.map((c) => c.profileId)]),
  ].map((id) => {
    const claim = claims.find((c) => c.profileId === id);
    const own = profiles.find((p) => p.profileId === id);
    const status = claim?.representativeStatus;
    const verified = status === "active" && claim?.status === "verified";
    const group: Group = verified ? "done" : status === "pending" ? "onReview" : "needAction";
    const city = claim?.profileCity ?? own?.profileCity ?? "";
    const age = claim?.profileAge ?? own?.profileAge ?? null;
    return {
      id,
      name: claim?.profileName ?? own?.profileName ?? "",
      details: [age ? String(age) : "", city ? cityName(city, locale) : ""]
        .filter(Boolean)
        .join(" · "),
      role: claim?.role ?? own?.roles[0] ?? null,
      group,
      // The guest can withdraw a live claim; a profile of their own can be (re)requested.
      canRevoke: status === "pending" || status === "active",
      canRequest: !!own && status !== "pending" && status !== "active",
      again: !!claim,
      label: !claim
        ? T.none
        : status === "pending"
          ? T.pending
          : verified
            ? `${T.verified}${claim.validUntil ? ` ${T.until} ${date(claim.validUntil)}` : ""}`
            : claim.status === "reverification"
              ? T.again
              : T.rejected,
    };
  });
  if (items.length === 0) return null;
  const busy = request.isPending || revoke.isPending || bulk;
  const count = (g: Group) => items.filter((i) => i.group === g).length;
  // Opens on what needs the owner's attention; a fully reviewed list stays folded.
  const current = filter ?? (count("needAction") ? "needAction" : "all");
  const folded = !open && filter === null && count("needAction") === 0 && items.length > 3;
  const needle = query.trim().toLocaleLowerCase();
  const shown = items
    .filter((i) => current === "all" || i.group === current)
    .filter((i) => !needle || `${i.name} ${i.details}`.toLocaleLowerCase().includes(needle))
    .sort((a, b) => ORDER[a.group] - ORDER[b.group] || a.name.localeCompare(b.name));
  const requestable = items.filter((i) => i.canRequest);
  const earliest = claims
    .filter((c) => c.representativeStatus === "active" && c.validUntil)
    .map((c) => c.validUntil!)
    .sort()[0];

  const requestAll = async () => {
    haptic.tap();
    setBulk(true);
    let sent = 0;
    let limited = false;
    for (const item of requestable) {
      const r = await trustRequest({
        data: { initData: await initData(), profileId: item.id },
      }).catch(() => null);
      if (r?.ok) sent++;
      else if (r?.reason === "rate_limited") {
        limited = true;
        break;
      }
    }
    setBulk(false);
    if (sent) haptic.success();
    toast[sent ? "success" : "error"](`${T.sentMany} ${sent}${limited ? `. ${T.limitMany}` : ""}`);
    done();
  };

  return (
    <section className="me-card" data-testid="my-trust">
      <h2 className="me-card-title meta">{T.title}</h2>
      <details className="text-[13px] text-ink-muted">
        <summary className="cursor-pointer select-none">{T.how}</summary>
        <p className="mt-1.5 text-ink-2 leading-relaxed">{T.intro}</p>
        {profiles.length > 0 && <p className="mt-1.5 leading-relaxed">{T.consent}</p>}
      </details>

      {folded ? (
        <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
          <div className="text-[14px] text-ink flex items-center gap-1.5">
            <ShieldCheck className="w-4 h-4 text-gold" aria-hidden="true" />
            {T.allVerified} ({items.length})
            {earliest ? (
              <span className="text-ink-muted">
                {" "}
                · {T.until} {date(earliest)}
              </span>
            ) : null}
          </div>
          <button
            type="button"
            className="btn-secondary btn-compact"
            onClick={() => {
              haptic.tap();
              setOpen(true);
            }}
          >
            {T.showList}
          </button>
        </div>
      ) : (
        <>
          <div className="mt-3 flex gap-1.5 overflow-x-auto pb-1" role="tablist">
            {(["needAction", "onReview", "done", "all"] as const).map((g) => {
              const n = g === "all" ? items.length : count(g);
              if (g !== "all" && n === 0) return null;
              return (
                <button
                  key={g}
                  type="button"
                  role="tab"
                  aria-selected={current === g}
                  onClick={() => {
                    haptic.tap();
                    setFilter(g);
                    setLimit(PAGE);
                  }}
                  className={`shrink-0 px-3 h-8 rounded-full border text-[13px] ${
                    current === g ? "border-gold text-gold bg-gold/5" : "border-line text-ink-2"
                  }`}
                >
                  {T[g]} {n}
                </button>
              );
            })}
          </div>
          {items.length > 6 && (
            <input
              type="search"
              value={query}
              onChange={(e) => {
                setQuery(e.target.value);
                setLimit(PAGE);
              }}
              placeholder={T.search}
              className="mt-2 w-full h-9 px-3 rounded-xl border border-line bg-transparent text-[14px] text-ink placeholder:text-ink-muted"
            />
          )}
          {current === "needAction" && requestable.length > 1 && (
            <button
              type="button"
              disabled={busy}
              onClick={() => void requestAll()}
              className="mt-2 btn-primary btn-compact"
            >
              {T.requestAll} ({requestable.length})
            </button>
          )}
          <ul className="mt-2 divide-y divide-line">
            {shown.length === 0 && <li className="py-3 text-[13px] text-ink-muted">{T.nothing}</li>}
            {shown.slice(0, limit).map((i) => (
              <li key={i.id} className="py-2 flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <div className="text-[15px] text-ink truncate">
                    {i.name}
                    {i.details ? <span className="text-ink-muted">, {i.details}</span> : null}
                  </div>
                  <div className="text-[12px] text-ink-muted flex items-center gap-1 truncate">
                    {i.group === "done" && (
                      <ShieldCheck className="w-3 h-3 text-gold shrink-0" aria-hidden="true" />
                    )}
                    {i.label}
                    {i.role ? ` · ${T[i.role]}` : ""}
                  </div>
                </div>
                {i.canRevoke ? (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() =>
                      void confirmAction(T.revokeConfirm).then((ok) => ok && revoke.mutate(i.id))
                    }
                    className="shrink-0 text-[13px] text-ink-muted underline underline-offset-2 px-1 py-1"
                  >
                    {T.revokeShort}
                  </button>
                ) : i.canRequest ? (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => {
                      haptic.tap();
                      request.mutate(i.id);
                    }}
                    className="shrink-0 btn-primary btn-compact"
                  >
                    {i.again ? T.requestAgain : T.checkShort}
                  </button>
                ) : null}
              </li>
            ))}
          </ul>
          <div className="mt-1 flex gap-2">
            {shown.length > limit && (
              <button
                type="button"
                className="btn-secondary btn-compact"
                onClick={() => setLimit((n) => n + PAGE)}
              >
                {T.more} ({shown.length - limit})
              </button>
            )}
            {open && (
              <button
                type="button"
                className="btn-secondary btn-compact"
                onClick={() => {
                  setOpen(false);
                  setFilter(null);
                }}
              >
                {T.hideList}
              </button>
            )}
          </div>
        </>
      )}
    </section>
  );
}

type Group = "needAction" | "onReview" | "done";
const ORDER: Record<Group, number> = { needAction: 0, onReview: 1, done: 2 };
const PAGE = 10;

type Item = {
  id: string;
  name: string;
  details: string;
  role: "owner" | "agency" | "manager" | null;
  group: Group;
  canRevoke: boolean;
  canRequest: boolean;
  again: boolean;
  label: string;
};
