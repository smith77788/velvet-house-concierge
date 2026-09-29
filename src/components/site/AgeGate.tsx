import { useEffect, useState } from "react";
import { motion, AnimatePresence } from "framer-motion";
import { Link } from "@tanstack/react-router";
import { useI18n } from "@/lib/i18n";
import { haptic, tg } from "@/lib/telegram";

export function AgeGate() {
  const { t } = useI18n();
  const [show, setShow] = useState(false);

  useEffect(() => {
    if (typeof window === "undefined") return;
    try {
      if (!localStorage.getItem("vh_age_ok")) setShow(true);
    } catch {
      setShow(true);
    }
  }, []);

  const accept = () => {
    try {
      localStorage.setItem("vh_age_ok", "1");
    } catch {
      /* ignore */
    }
    haptic.success();
    setShow(false);
  };

  const leave = () => {
    const w = tg();
    if (w) w.close();
    else window.location.href = "https://www.google.com";
  };

  return (
    <AnimatePresence>
      {show && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          className="fixed inset-0 z-[60] grid place-items-center bg-onyx/97 backdrop-blur-md px-6"
        >
          <motion.div
            initial={{ y: 16, opacity: 0 }}
            animate={{ y: 0, opacity: 1 }}
            transition={{ delay: 0.05 }}
            className="glass-strong gold-border max-w-md w-full p-8 text-center noise relative"
          >
            <div className="serif text-3xl text-gold mb-2 tracking-[0.3em]">{t("age.badge")}</div>
            <h2 className="serif text-2xl text-ivory mb-4">{t("age.title")}</h2>
            <p className="text-sm text-ivory/70 leading-relaxed mb-7">{t("age.lede")}</p>
            <div className="flex flex-col gap-3">
              <button
                onClick={accept}
                className="px-8 py-3.5 bg-gold text-onyx text-xs uppercase tracking-[0.25em] hover:bg-gold-soft transition-colors"
              >
                {t("age.enter")}
              </button>
              <button
                onClick={leave}
                className="px-8 py-3 gold-border text-ivory/70 text-xs uppercase tracking-[0.25em] hover:text-ivory transition-colors"
              >
                {t("age.leave")}
              </button>
            </div>
            <p className="mt-5 text-[10px] text-ivory/40">
              <Link to="/legal" className="hover:text-gold">
                {t("nav.legal")}
              </Link>
            </p>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
