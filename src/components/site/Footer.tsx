import { Link } from "@tanstack/react-router";

export function Footer() {
  return (
    <footer className="border-t border-gold/15 mt-32 bg-onyx">
      <div className="container-luxe py-16 grid md:grid-cols-4 gap-12">
        <div className="md:col-span-2">
          <div className="serif text-2xl tracking-[0.25em]">
            <span className="text-ivory">VELVET</span> <span className="text-gold">HOUSE</span>
          </div>
          <p className="mt-6 text-sm text-ivory/60 max-w-md leading-relaxed">
            Международное лицензированное агентство премиальных компаньонов и
            светского консьерж-сервиса. Конфиденциальность, изысканность, безупречный сервис.
          </p>
          <p className="mt-6 text-xs text-ivory/40">KvK 00000000 · NL · 18+</p>
        </div>

        <div>
          <h4 className="text-xs uppercase tracking-[0.25em] text-gold mb-5">Навигация</h4>
          <ul className="space-y-3 text-sm text-ivory/70">
            <li><Link to="/profiles" className="hover:text-gold transition-colors">Анкеты</Link></li>
            <li><Link to="/about" className="hover:text-gold transition-colors">О нас</Link></li>
            <li><Link to="/contact" className="hover:text-gold transition-colors">Контакты</Link></li>
          </ul>
        </div>

        <div>
          <h4 className="text-xs uppercase tracking-[0.25em] text-gold mb-5">Юридическое</h4>
          <ul className="space-y-3 text-sm text-ivory/70">
            <li><Link to="/legal/privacy" className="hover:text-gold transition-colors">Конфиденциальность</Link></li>
            <li><Link to="/legal/terms" className="hover:text-gold transition-colors">Условия</Link></li>
            <li><Link to="/login" className="hover:text-gold transition-colors">Вход для администратора</Link></li>
          </ul>
        </div>
      </div>
      <div className="border-t border-gold/10">
        <div className="container-luxe py-6 flex flex-col md:flex-row gap-3 items-center justify-between text-xs text-ivory/40">
          <span>© {new Date().getFullYear()} Velvet House. Все права защищены.</span>
          <span className="tracking-[0.2em] uppercase">Discreet · International · Premium</span>
        </div>
      </div>
    </footer>
  );
}
