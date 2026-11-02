import { BadgeCheck, Images, Video } from "lucide-react";
import type { ProfileChecks as Checks } from "@/lib/profiles";
import { checkLines, checksCopy } from "@/lib/profile-checks";

const ICON = { video: Video, age: BadgeCheck, photos: Images } as const;

/** "Profile checks": what was verified and how recently, never who did it. */
export function ProfileChecks({ checks, locale }: { checks?: Checks; locale: string }) {
  const lines = checkLines(checks, locale);
  if (!lines.length) return null;
  const copy = checksCopy(locale);
  return (
    <aside
      className="mt-4 border border-line rounded-2xl bg-paper-2/60 px-4 py-3"
      aria-label={copy.title}
    >
      <p className="meta-xs text-ink-muted">{copy.title}</p>
      <ul className="mt-2 space-y-1.5">
        {lines.map((l) => {
          const Icon = ICON[l.kind];
          return (
            <li
              key={l.kind}
              className={`flex items-start gap-2.5 text-[13px] leading-snug ${l.faded ? "text-ink-muted" : "text-ink"}`}
            >
              <Icon
                className={`mt-[2px] h-3.5 w-3.5 shrink-0 ${l.faded ? "text-ink-muted" : "text-brand"}`}
                strokeWidth={1.6}
                aria-hidden="true"
              />
              {l.text}
            </li>
          );
        })}
      </ul>
    </aside>
  );
}
