import { Link } from "@tanstack/react-router";
import { ArrowUpRight, KeyRound, LockKeyhole, Sparkles } from "lucide-react";
import { useId } from "react";
import { useI18n } from "@/lib/i18n";
import { haptic } from "@/lib/telegram";

type PremiumAccessPromoProps = {
  /** Compact is used inside secondary screens; the full card is for catalog intent. */
  compact?: boolean;
};

/** A single, reusable conversion surface for the paid private catalogue. */
export function PremiumAccessPromo({ compact = false }: PremiumAccessPromoProps) {
  const { t } = useI18n();
  const titleId = useId();

  if (compact) {
    return (
      <Link
        to="/premium"
        onClick={() => haptic.tap()}
        className="premium-access-compact"
        aria-label={t("premium.cta.action")}
      >
        <span className="premium-access-compact-icon" aria-hidden="true">
          <KeyRound />
        </span>
        <span className="min-w-0">
          <strong>{t("premium.cta.label")}</strong>
          <small>{t("premium.cta.note")}</small>
        </span>
        <ArrowUpRight aria-hidden="true" />
      </Link>
    );
  }

  return (
    <section className="premium-access-promo" aria-labelledby={titleId}>
      <div className="premium-access-promo-mark" aria-hidden="true">
        <LockKeyhole />
      </div>
      <div className="min-w-0 flex-1">
        <span className="premium-access-promo-eyebrow">
          <Sparkles aria-hidden="true" /> {t("premium.cta.eyebrow")}
        </span>
        <h2 id={titleId}>{t("premium.cta.title")}</h2>
        <p>{t("premium.cta.note")}</p>
      </div>
      <Link
        to="/premium"
        onClick={() => haptic.tap()}
        className="premium-access-promo-action"
      >
        {t("premium.cta.action")}
        <ArrowUpRight aria-hidden="true" />
      </Link>
    </section>
  );
}
