import { useEffect, useRef, useState } from "react";
import { BrandLockup } from "./BrandMark";
import { m, AnimatePresence, useReducedMotion } from "framer-motion";
import { Link, useRouterState } from "@tanstack/react-router";
import { useI18n } from "@/lib/i18n";
import { haptic, isTelegram, setMainButtonBlocked, tg } from "@/lib/telegram";
import { EASE } from "./Reveal";

const AGE_KEY = "vh_age_ok";
const COOKIE_KEY = "vh_cookie_consent";

function read(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}
function write(key: string, value: string) {
  try {
    localStorage.setItem(key, value);
  } catch {
    /* ignore */
  }
}

/**
 * 18+ gate (full-screen, first visit) followed by a discreet cookie notice.
 * Both are client-only and persisted in localStorage.
 */
export function AgeGate() {
  const { t } = useI18n();
  const reduce = useReducedMotion();
  // Unconfirmed visitors see the gate everywhere except the legal page it links
  // to; leaving that page brings the gate back (it was a way around it).
  const [pending, setPending] = useState(false);
  const onLegal = useRouterState({ select: (s) => s.location.pathname === "/legal" });
  const show = pending && !onLegal;
  const [cookie, setCookie] = useState(false);
  const gateRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const ageOk = !!read(AGE_KEY);
    setPending(!ageOk);
    if (ageOk && !read(COOKIE_KEY)) setCookie(true);
  }, []);

  // Telegram's native MainButton sits outside the page: hide it under the gate.
  useEffect(() => {
    setMainButtonBlocked(show);
    return () => setMainButtonBlocked(false);
  }, [show]);

  // Lock page scroll behind the gate, and make the page behind it inert so
  // Tab and screen readers stay inside the modal (aria-modal alone does not
  // stop keyboard focus from reaching the top bar and links underneath).
  useEffect(() => {
    if (!show) return;
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const gate = gateRef.current;
    const behind = gate?.parentElement
      ? Array.from(gate.parentElement.children).filter(
          (el): el is HTMLElement => el !== gate && el instanceof HTMLElement && !el.inert,
        )
      : [];
    for (const el of behind) el.inert = true;
    return () => {
      document.body.style.overflow = prev;
      for (const el of behind) el.inert = false;
    };
  }, [show]);

  const accept = () => {
    write(AGE_KEY, "1");
    haptic.success();
    setPending(false);
    if (!read(COOKIE_KEY)) window.setTimeout(() => setCookie(true), 900);
  };

  const leave = () => {
    haptic.tap();
    const w = tg();
    // The SDK is loaded in plain browsers too, where close() does nothing.
    if (w && isTelegram()) w.close();
    else window.location.href = "https://www.google.com";
  };

  const consent = (value: "all" | "essential") => {
    write(COOKIE_KEY, value);
    haptic.select();
    setCookie(false);
  };

  return (
    <>
      <AnimatePresence>
        {show && (
          <m.div
            key="age"
            ref={gateRef}
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.6, ease: EASE }}
            className="fixed inset-0 z-[60] bg-paper overflow-y-auto"
            role="dialog"
            aria-modal="true"
            aria-labelledby="age-title"
            aria-describedby="age-desc"
          >
            <div className="min-h-full flex flex-col safe-top">
              <m.div
                initial={{ opacity: 0, y: reduce ? 0 : 14 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: 0.9, delay: 0.1, ease: EASE }}
                className="flex-1 container-narrow flex flex-col justify-center py-10"
              >
                <div className="max-w-md">
                  <BrandLockup eager className="w-[9.5rem] md:w-[11rem] mb-8 -ms-2" />
                  <div className="numeral text-gold-metal text-[4.25rem] md:text-[6rem] leading-none">
                    {t("age.badge")}
                  </div>
                  <div className="mt-8 h-px w-12 bg-brand" aria-hidden="true" />
                  <h2 id="age-title" className="mt-8 display-sm text-ink">
                    {t("age.title")}
                  </h2>
                  <p id="age-desc" className="mt-4 text-[0.9375rem] leading-relaxed text-ink-2">
                    {t("age.lede")}
                  </p>
                  <div className="mt-9 flex flex-col gap-2">
                    <button type="button" onClick={accept} className="btn-primary w-full" autoFocus>
                      {t("age.enter")}
                    </button>
                    <button
                      type="button"
                      onClick={leave}
                      className="min-h-12 text-[0.9375rem] text-ink-muted hover:text-ink transition-colors"
                    >
                      {t("age.leave")}
                    </button>
                  </div>
                </div>
              </m.div>

              <div className="container-narrow pb-[calc(2rem+var(--safe-bottom))]">
                <Link
                  to="/legal"
                  onClick={() => haptic.tap()}
                  className="meta text-ink-muted hover:text-ink transition-colors"
                >
                  {t("nav.legal")}
                </Link>
              </div>
            </div>
          </m.div>
        )}
      </AnimatePresence>

      <AnimatePresence>
        {cookie && !show && (
          <m.div
            key="cookie"
            initial={{ opacity: 0, y: reduce ? 0 : 16 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: reduce ? 0 : 16 }}
            transition={{ duration: 0.7, ease: EASE }}
            role="region"
            aria-label={t("cookie.title")}
            className="fixed z-50 inset-x-3 md:inset-x-auto md:end-6 md:w-[24rem] bottom-[calc(var(--tabbar-h)+var(--safe-bottom)+0.75rem)] md:bottom-6"
          >
            {/* A slim strip, not a card: right after the 18+ gate it must not
                cover the first profiles or the "Ask the price" button. */}
            <div className="bg-card/95 backdrop-blur border border-line rounded-2xl shadow-[0_24px_60px_-28px_rgb(26_25_21/0.35)] ps-3.5 pe-2 py-2 flex items-center gap-3">
              <p className="flex-1 min-w-0 text-[11px] leading-snug text-ink-2">
                {t("cookie.lede")}{" "}
                <Link
                  to="/legal"
                  onClick={() => haptic.tap()}
                  className="underline underline-offset-2 decoration-line-strong hover:decoration-ink"
                >
                  {t("legal.privacy")}
                </Link>
              </p>
              <div className="shrink-0 flex flex-col items-stretch">
                <button
                  type="button"
                  onClick={() => consent("all")}
                  className="btn-primary btn-compact"
                >
                  {t("cookie.accept")}
                </button>
                <button
                  type="button"
                  onClick={() => consent("essential")}
                  className="min-h-8 px-1 text-[11px] text-ink-muted hover:text-ink transition-colors"
                >
                  {t("cookie.essential")}
                </button>
              </div>
            </div>
          </m.div>
        )}
      </AnimatePresence>
    </>
  );
}
