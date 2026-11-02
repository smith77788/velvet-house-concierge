import { useI18n } from "@/lib/i18n";

/**
 * The brand wordmark. A single-word brand is set in light, widely spaced
 * capitals, like the house signage; a multi-word name keeps the editorial form
 * (first word upright, the rest in light italic). Owner-editable.
 */
export function Wordmark({ name }: { name?: string } = {}) {
  const { brand } = useI18n();
  const [first, ...rest] = (name ?? brand.name).trim().split(/\s+/);
  if (rest.length === 0) {
    return (
      <span className="uppercase font-light text-[0.86em] tracking-[0.34em] me-[-0.34em]">
        {first}
      </span>
    );
  }
  return (
    <>
      {first}
      <span className="italic font-light"> {rest.join(" ")}</span>
    </>
  );
}
