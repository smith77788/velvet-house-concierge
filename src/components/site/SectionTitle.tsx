import { Reveal } from "./Reveal";

/**
 * Editorial section header:
 *   01 — EYEBROW ———————————————
 *   Large serif title
 *   Optional lede
 *
 * Use `as="h1"` + `size="xl"` for page headers (one h1 per page).
 */
export function SectionTitle({
  eyebrow,
  title,
  align = "left",
  index,
  as = "h2",
  size = "md",
  rule = true,
  id,
  icon,
  children,
}: {
  eyebrow?: string;
  title: string;
  align?: "left" | "center";
  /** Section number, e.g. "01". */
  index?: string;
  as?: "h1" | "h2";
  size?: "xl" | "lg" | "md";
  /** Draw the hairline after the eyebrow. */
  rule?: boolean;
  /** Heading id, for a section's aria-labelledby. */
  id?: string;
  /** A small mark set in line with the eyebrow (not on a line of its own). */
  icon?: React.ReactNode;
  children?: React.ReactNode;
}) {
  const Heading = as;
  const centered = align === "center";
  const titleClass =
    size === "xl"
      ? "display-lg"
      : size === "lg"
        ? "display-md"
        : "display-sm md:text-[2.25rem] md:leading-[1.08]";
  const isPageHeader = as === "h1";

  const meta = (eyebrow || index || icon) && (
    <div
      className={`flex items-center gap-3 meta text-ink-muted mb-5 md:mb-7 ${centered ? "justify-center" : ""}`}
    >
      {icon && (
        <span className="text-brand [&>svg]:h-4 [&>svg]:w-4" aria-hidden="true">
          {icon}
        </span>
      )}
      {index && <span className="text-brand">{index}</span>}
      {index && eyebrow && <span aria-hidden="true">—</span>}
      {eyebrow && <span>{eyebrow}</span>}
      {rule && !centered && <span className="h-px flex-1 bg-line" aria-hidden="true" />}
    </div>
  );

  const body = (
    <>
      <Heading id={id} className={`${titleClass} text-ink`}>
        {title}
      </Heading>
      {children && (
        <div className={`mt-5 md:mt-6 lede max-w-[38rem] ${centered ? "mx-auto" : ""}`}>
          {children}
        </div>
      )}
    </>
  );

  // Page headers animate with CSS (paint before hydration, good for LCP);
  // in-page sections reveal on scroll.
  if (isPageHeader) {
    return (
      <header className={centered ? "text-center max-w-3xl mx-auto" : "max-w-4xl"}>
        <div className="animate-fade-up">{meta}</div>
        <div className="animate-fade-up delay-1">{body}</div>
      </header>
    );
  }

  return (
    <div className={centered ? "text-center max-w-3xl mx-auto" : "max-w-4xl"}>
      {meta && <Reveal>{meta}</Reveal>}
      <Reveal delay={0.06}>{body}</Reveal>
    </div>
  );
}
