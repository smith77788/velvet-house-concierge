import { useI18n } from "@/lib/i18n";

/** The gold spade emblem (transparent, works on every dark surface). */
export function BrandMark({ className = "", size = 34 }: { className?: string; size?: number }) {
  return (
    <img
      src="/brand/trump-curves-mark.webp"
      alt=""
      width={size}
      height={size}
      decoding="async"
      className={className}
    />
  );
}

/** Full logo: emblem, name and the "we hold all the curves" line. */
export function BrandLockup({
  className = "",
  eager = false,
}: {
  className?: string;
  eager?: boolean;
}) {
  const { brand } = useI18n();
  return (
    <img
      src="/brand/trump-curves-lockup.webp"
      // Shown at 9–13.5rem: phones take the 360px file (23 KB instead of 63 KB).
      srcSet="/brand/trump-curves-lockup-360.webp 360w, /brand/trump-curves-lockup.webp 640w"
      sizes="(min-width: 768px) 216px, 168px"
      alt={brand.name}
      width={640}
      height={472}
      decoding="async"
      loading={eager ? "eager" : "lazy"}
      className={`brand-lockup ${className}`}
    />
  );
}
