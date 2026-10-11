import { useI18n } from "@/lib/i18n";

/** The brand wordmark: first word upright, the rest in light italic. Owner-editable. */
export function Wordmark() {
  const { brand } = useI18n();
  const [first, ...rest] = brand.name.trim().split(/\s+/);
  return (
    <>
      {first}
      {rest.length > 0 && <span className="italic font-light"> {rest.join(" ")}</span>}
    </>
  );
}
