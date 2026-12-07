import { useEffect, useRef, useState } from "react";
import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { ShieldAlert, ShieldCheck } from "lucide-react";
import { SectionTitle } from "@/components/site/SectionTitle";
import { MoreLinks } from "@/components/site/MoreLinks";
import { useI18n } from "@/lib/i18n";
import { haptic } from "@/lib/telegram";
import { localeFromSearch, seo } from "@/lib/site";
import { verifyOfficial, type VerifyResult } from "@/lib/verify.server";
import { VERIFY_TEXT } from "@/lib/verify-text";
import { useAppBack } from "@/lib/use-app-back";

// "Is this really Trump Curves?" A guest pastes the account, number, site or
// payment details someone gave them in our name and sees at once whether it is
// ours. Impostors are what most often stop a cautious guest from paying.

export const Route = createFileRoute("/verify")({
  validateSearch: (s: Record<string, unknown>): { q?: string } =>
    typeof s.q === "string" && s.q.length <= 200 ? { q: s.q } : {},
  head: ({ match }) =>
    seo({
      title: {
        ru: "Проверка подлинности",
        en: "Verify it is us",
        ar: "تحقق من هويتنا",
      },
      description: {
        ru: "Проверьте, что аккаунт Telegram, телефон, сайт или реквизиты действительно принадлежат TRUMP CURVES. Защита от мошенников, которые пишут от нашего имени.",
        en: "Check that a Telegram account, phone, site or payment details really belong to TRUMP CURVES. Protection from impostors writing in our name.",
        ar: "تحقق من أن حساب تيليجرام أو الهاتف أو الموقع أو بيانات الدفع تعود فعلاً إلى TRUMP CURVES. حماية من المحتالين الذين يكتبون باسمنا.",
      },
      path: "/verify",
      locale: localeFromSearch(match.search),
    }),
  component: VerifyPage,
});

function VerifyPage() {
  const { locale } = useI18n();
  const T = VERIFY_TEXT[locale] ?? VERIFY_TEXT.en;
  const nav = useNavigate();
  useAppBack(() => nav({ to: "/" }));
  const { q } = Route.useSearch();
  const [value, setValue] = useState(q ?? "");
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<VerifyResult | "error" | null>(null);
  const [checked, setChecked] = useState("");

  const resultRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  const run = async (raw: string) => {
    const v = raw.trim();
    if (!v || busy) return;
    setBusy(true);
    try {
      const r = await verifyOfficial({ data: { value: v } });
      setResult(r);
      setChecked(v);
      if (r.status === "official") haptic.success();
      else if (r.status === "unknown") haptic.error();
    } catch {
      setResult("error");
    } finally {
      setBusy(false);
    }
    // On a phone the keyboard covers the verdict: close it and bring the card up.
    if (window.matchMedia("(pointer: coarse)").matches) inputRef.current?.blur();
    requestAnimationFrame(() =>
      resultRef.current?.scrollIntoView({ block: "nearest", behavior: "smooth" }),
    );
  };
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    void run(value);
  };
  // A link like /verify?q=@name (from the bot or a guest) checks straight away.
  const autoRan = useRef(false);
  useEffect(() => {
    if (autoRan.current || !q?.trim()) return;
    autoRan.current = true;
    void run(q);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once, on arrival
  }, []);

  return (
    <>
      <section className="container-page pt-6 md:pt-14 pb-6 md:pb-10">
        <SectionTitle as="h1" size="lg" eyebrow={T.eyebrow} title={T.title} rule={false}>
          {T.lede}
        </SectionTitle>
      </section>

      <section className="container-page grid lg:grid-cols-12 gap-x-12 gap-y-10">
        <div className="lg:col-span-7">
          <form onSubmit={submit} className="inq-panel" noValidate>
            <label htmlFor="verify-input" className="block meta text-ink-muted mb-3">
              {T.label}
            </label>
            <input
              id="verify-input"
              ref={inputRef}
              value={value}
              onChange={(e) => {
                setValue(e.target.value);
                setResult(null);
              }}
              maxLength={200}
              autoComplete="off"
              autoCapitalize="off"
              spellCheck={false}
              inputMode="text"
              enterKeyHint="search"
              placeholder={T.placeholder}
              className="inq-input"
            />
            <button
              type="submit"
              disabled={busy || !value.trim()}
              className="btn-primary mt-5 w-full sm:w-auto"
            >
              {busy ? T.checking : T.check}
            </button>

            <div aria-live="polite" ref={resultRef} className="scroll-mb-24">
              {result && <ResultCard result={result} value={checked} T={T} />}
            </div>
          </form>
        </div>

        <aside className="lg:col-span-5" aria-labelledby="verify-rules">
          <h2 id="verify-rules" className="flex items-center gap-3 meta text-ink-muted mb-4">
            {T.rulesTitle}
            <span className="h-px flex-1 bg-line" aria-hidden="true" />
          </h2>
          <ol className="space-y-4">
            {T.rules.map((rule, i) => (
              <li key={rule} className="flex gap-3 text-[0.9375rem] leading-relaxed text-ink-2">
                <span className="meta text-ink-muted tabular-nums pt-[3px]">
                  {String(i + 1).padStart(2, "0")}
                </span>
                <span>{rule}</span>
              </li>
            ))}
          </ol>
          <Link
            to="/contact"
            onClick={() => haptic.tap()}
            className="mt-8 inline-flex link-line text-[0.9375rem] text-ink"
          >
            {T.report} <span aria-hidden="true">→</span>
          </Link>
        </aside>
      </section>

      <MoreLinks />
    </>
  );
}

function ResultCard({
  result,
  value,
  T,
}: {
  result: VerifyResult | "error";
  value: string;
  T: (typeof VERIFY_TEXT)["ru"];
}) {
  if (result === "error" || result.status === "rate_limited" || result.status === "invalid") {
    const text =
      result === "error" ? T.error : result.status === "rate_limited" ? T.rateLimited : T.invalid;
    return <p className="mt-5 text-[0.9375rem] text-ink-2">{text}</p>;
  }
  const ok = result.status === "official";
  const Icon = ok ? ShieldCheck : ShieldAlert;
  return (
    <div
      className={`mt-6 rounded-2xl border p-5 ${ok ? "border-gold-line" : "border-[color:var(--destructive)]"}`}
      role="status"
    >
      <div className="flex items-start gap-3">
        <Icon
          className={`w-6 h-6 shrink-0 ${ok ? "text-brand" : "text-[color:var(--destructive)]"}`}
          strokeWidth={1.4}
          aria-hidden="true"
        />
        <div className="min-w-0">
          <p className="serif text-[1.25rem] leading-snug text-ink">
            {ok ? T.official : T.unknown}
          </p>
          <p className="mt-1 text-[13px] text-ink-muted break-all">
            {value}
            {ok ? ` · ${T.roles[result.role]}` : ""}
          </p>
          <p className="mt-3 text-[0.9375rem] leading-relaxed text-ink-2">
            {ok ? T.officialHint : T.unknownHint}
          </p>
          {!ok && (result.kind === "telegram" || result.kind === "phone") && (
            <p className="mt-2 text-[13px] leading-relaxed text-ink-muted">{T.modelNote}</p>
          )}
        </div>
      </div>
    </div>
  );
}
