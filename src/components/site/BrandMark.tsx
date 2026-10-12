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
      alt={brand.name}
      width={640}
      height={472}
      decoding="async"
      loading={eager ? "eager" : "lazy"}
      className={`brand-lockup ${className}`}
    />
  );
}
