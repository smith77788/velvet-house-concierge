import { motion, useReducedMotion } from "framer-motion";

export const EASE = [0.22, 1, 0.36, 1] as const;

type Props = {
  children: React.ReactNode;
  className?: string;
  /** Seconds. Keep small — stagger, don't choreograph. */
  delay?: number;
  /** Vertical travel in px (8–16 keeps it quiet). */
  y?: number;
  as?: "div" | "li" | "section" | "article";
};

/**
 * Slow, quiet entrance on scroll (fade + short rise). Used for below-the-fold
 * content only — hero copy uses CSS animations so it paints without JS.
 * Honours prefers-reduced-motion (fade only, no travel).
 */
export function Reveal({ children, className, delay = 0, y = 12, as = "div" }: Props) {
  const reduce = useReducedMotion();
  const anim = {
    className,
    initial: { opacity: 0, y: reduce ? 0 : y },
    whileInView: { opacity: 1, y: 0 },
    viewport: { once: true, margin: "0px 0px -8% 0px" as const },
    transition: { duration: reduce ? 0.2 : 0.9, delay: reduce ? 0 : delay, ease: EASE },
  };
  if (as === "li") return <motion.li {...anim}>{children}</motion.li>;
  if (as === "section") return <motion.section {...anim}>{children}</motion.section>;
  if (as === "article") return <motion.article {...anim}>{children}</motion.article>;
  return <motion.div {...anim}>{children}</motion.div>;
}
