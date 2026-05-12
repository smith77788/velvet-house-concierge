import { useEffect, useState } from "react";
import { motion, AnimatePresence } from "framer-motion";

export function CookieBanner() {
  const [show, setShow] = useState(false);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const t = setTimeout(() => {
      if (!localStorage.getItem("vh_cookies_ok")) setShow(true);
    }, 1200);
    return () => clearTimeout(t);
  }, []);

  const decide = (accept: boolean) => {
    localStorage.setItem("vh_cookies_ok", accept ? "all" : "essential");
    setShow(false);
  };

  return (
    <AnimatePresence>
      {show && (
        <motion.div
          initial={{ y: 80, opacity: 0 }}
          animate={{ y: 0, opacity: 1 }}
          exit={{ y: 80, opacity: 0 }}
          transition={{ duration: 0.5, ease: [0.22, 1, 0.36, 1] }}
          className="fixed bottom-4 inset-x-4 md:inset-x-auto md:right-6 md:left-6 lg:left-auto md:max-w-md z-40"
        >
          <div className="glass-strong gold-border p-5 md:p-6 shadow-elegant">
            <h4 className="serif text-lg text-ivory mb-2">Конфиденциальность</h4>
            <p className="text-xs text-ivory/70 leading-relaxed mb-4">
              Мы используем cookies для работы сайта и аналитики. Принимая, вы соглашаетесь
              с нашей <a href="/legal/privacy" className="text-gold underline">политикой</a>.
            </p>
            <div className="flex gap-2">
              <button
                onClick={() => decide(true)}
                className="flex-1 px-4 py-2.5 bg-gold text-onyx text-[10px] uppercase tracking-[0.2em] hover:bg-gold-soft"
              >
                Принять
              </button>
              <button
                onClick={() => decide(false)}
                className="flex-1 px-4 py-2.5 gold-border text-ivory text-[10px] uppercase tracking-[0.2em]"
              >
                Только нужные
              </button>
            </div>
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
