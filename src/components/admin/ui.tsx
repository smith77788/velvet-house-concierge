// Shared building blocks of the admin panel. Colours come only from the site's
// design tokens (paper / ink / brand / line), so the panel follows the public
// palette automatically.
import type { ReactNode } from "react";

/** Text input / select / textarea look. */
export const INPUT =
  "w-full min-h-11 px-3.5 py-2.5 rounded-xl bg-paper-2 border border-line-strong text-ink text-[0.9375rem] placeholder:text-ink-muted/70 transition-colors focus:outline-none focus:border-brand focus:ring-2 focus:ring-brand/20 disabled:opacity-60";

/** A raised panel. */
export const CARD = "rounded-2xl border border-line bg-card shadow-[var(--edge-light)]";

export function Section({
  title,
  hint,
  actions,
  children,
}: {
  title: string;
  hint?: ReactNode;
  actions?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section className={`${CARD} p-4 sm:p-5`}>
      <div className="flex flex-wrap items-start justify-between gap-3 mb-4">
        <div className="min-w-0">
          <h2 className="font-serif text-xl text-ink leading-tight">{title}</h2>
          {hint && <p className="mt-1 text-[0.8125rem] leading-relaxed text-ink-muted">{hint}</p>}
        </div>
        {actions && <div className="flex flex-wrap gap-2">{actions}</div>}
      </div>
      {children}
    </section>
  );
}

/** A labelled form field. */
export function Field({
  label,
  hint,
  children,
  className = "",
}: {
  label: string;
  hint?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <label className={`block ${className}`}>
      <span className="block mb-1.5 text-[0.8125rem] font-medium text-ink-2">{label}</span>
      {children}
      {hint && <span className="block mt-1 text-[0.75rem] text-ink-muted">{hint}</span>}
    </label>
  );
}

export function Empty({ children }: { children: ReactNode }) {
  return (
    <div className="rounded-2xl border border-dashed border-line-strong px-4 py-10 text-center text-sm text-ink-muted">
      {children}
    </div>
  );
}

export function Badge({
  tone = "muted",
  children,
}: {
  tone?: "muted" | "brand" | "ok" | "warn";
  children: ReactNode;
}) {
  const cls = {
    muted: "border-line-strong text-ink-muted",
    brand: "border-gold-line text-brand-2 bg-brand-tint",
    ok: "border-emerald-400/30 text-emerald-300 bg-emerald-400/10",
    warn: "border-amber-400/30 text-amber-300 bg-amber-400/10",
  }[tone];
  return (
    <span
      className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[0.6875rem] font-medium ${cls}`}
    >
      {children}
    </span>
  );
}
