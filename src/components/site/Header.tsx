import { Link, useRouterState } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { Menu, X } from "lucide-react";

const NAV = [
  { to: "/", label: "Главная" },
  { to: "/profiles", label: "Анкеты" },
  { to: "/about", label: "О нас" },
  { to: "/contact", label: "Контакты" },
];

export function Header() {
  const [open, setOpen] = useState(false);
  const [scrolled, setScrolled] = useState(false);
  const pathname = useRouterState({ select: (s) => s.location.pathname });

  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 20);
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);

  useEffect(() => { setOpen(false); }, [pathname]);

  useEffect(() => {
    document.body.style.overflow = open ? "hidden" : "";
    return () => { document.body.style.overflow = ""; };
  }, [open]);

  return (
    <>
      <header
        className={`fixed top-0 inset-x-0 z-40 transition-all duration-500 ${
          scrolled || open ? "glass-strong" : "bg-transparent"
        }`}
      >
        <div className="container-luxe flex items-center justify-between h-16 md:h-20">
          <Link to="/" className="flex items-center gap-2 group">
            <span className="serif text-xl md:text-2xl tracking-[0.25em] text-ivory">VELVET</span>
            <span className="serif text-xl md:text-2xl tracking-[0.25em] text-gold">HOUSE</span>
          </Link>

          <nav className="hidden md:flex items-center gap-10">
            {NAV.map((n) => (
              <Link
                key={n.to}
                to={n.to}
                className={`text-xs uppercase tracking-[0.2em] gold-underline transition-colors ${
                  pathname === n.to ? "text-gold" : "text-ivory/80 hover:text-ivory"
                }`}
              >
                {n.label}
              </Link>
            ))}
          </nav>

          <div className="flex items-center gap-3">
            <Link
              to="/profiles"
              className="hidden md:inline-flex items-center text-xs uppercase tracking-[0.2em] px-5 py-3 gold-border text-gold hover:bg-gold hover:text-onyx transition-all duration-500"
            >
              Частный запрос
            </Link>
            <button
              onClick={() => setOpen((o) => !o)}
              className="md:hidden w-10 h-10 grid place-items-center text-ivory"
              aria-label="Меню"
            >
              {open ? <X className="w-5 h-5" /> : <Menu className="w-5 h-5" />}
            </button>
          </div>
        </div>
      </header>

      <AnimatePresence>
        {open && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.4 }}
            className="fixed inset-0 z-30 md:hidden glass-strong"
          >
            <div className="pt-24 px-6 flex flex-col gap-8">
              {NAV.map((n, i) => (
                <motion.div
                  key={n.to}
                  initial={{ opacity: 0, y: 20 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ delay: 0.1 + i * 0.06 }}
                >
                  <Link
                    to={n.to}
                    className="serif text-3xl tracking-tight text-ivory hover:text-gold transition-colors"
                  >
                    {n.label}
                  </Link>
                </motion.div>
              ))}
              <motion.div
                initial={{ opacity: 0, y: 20 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ delay: 0.4 }}
                className="pt-8"
              >
                <Link
                  to="/profiles"
                  className="inline-flex items-center text-xs uppercase tracking-[0.25em] px-6 py-4 gold-border text-gold"
                >
                  Частный запрос
                </Link>
              </motion.div>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </>
  );
}
