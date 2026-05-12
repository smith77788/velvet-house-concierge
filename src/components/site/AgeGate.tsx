import { useEffect, useState } from "react";
import { motion, AnimatePresence } from "framer-motion";

export function AgeGate() {
  const [show, setShow] = useState(false);

  useEffect(() => {
    if (typeof window === "undefined") return;
    if (!localStorage.getItem("vh_age_ok")) setShow(true);
  }, []);

  const accept = () => {
    localStorage.setItem("vh_age_ok", "1");
    setShow(false);
  };

  return (
    <AnimatePresence>
      {show && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          className="fixed inset-0 z-[60] grid place-items-center bg-onyx/95 backdrop-blur-md px-6"
        >
          <motion.div
            initial={{ y: 20, opacity: 0 }}
            animate={{ y: 0, opacity: 1 }}
            transition={{ delay: 0.1 }}
            className="glass-strong gold-border max-w-lg w-full p-10 text-center relative noise"
          >
            <div className="serif text-3xl text-gold mb-2 tracking-[0.3em]">18+</div>
            <h2 className="serif text-2xl text-ivory mb-4">Подтвердите возраст</h2>
            <p className="text-sm text-ivory/70 leading-relaxed mb-8">
              Этот сайт предназначен исключительно для лиц старше 18 лет.
              Продолжая, вы подтверждаете своё совершеннолетие и согласие с
              <a href="/legal/terms" className="text-gold hover:underline"> условиями использования</a>.
            </p>
            <div className="flex flex-col sm:flex-row gap-3 justify-center">
              <button
                onClick={accept}
                className="px-8 py-3 bg-gold text-onyx text-xs uppercase tracking-[0.25em] hover:bg-gold-soft transition-colors"
              >
                Мне есть 18 — войти
              </button>
              <a
                href="https://www.google.com"
                className="px-8 py-3 gold-border text-ivory/70 text-xs uppercase tracking-[0.25em] hover:text-ivory transition-colors"
              >
                Покинуть сайт
              </a>
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
