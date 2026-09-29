import { Link } from "@tanstack/react-router";
import { BRAND } from "@/lib/site";
import { LanguageSwitcher } from "./LanguageSwitcher";
import { haptic } from "@/lib/telegram";

export function TopBar() {
  return (
    <header className="sticky top-0 z-30 glass-strong border-b border-gold/10">
      <div className="container-luxe flex items-center justify-between h-14">
        <Link to="/" onClick={() => haptic.tap()} className="flex items-baseline gap-1.5">
          <span className="serif text-base tracking-[0.28em] text-ivory">{BRAND.wordmark[0]}</span>
          <span className="serif text-base tracking-[0.28em] text-gold">{BRAND.wordmark[1]}</span>
        </Link>
        <LanguageSwitcher />
      </div>
    </header>
  );
}
