import { useMemo, useState } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import {
  addDays,
  CALENDAR_HORIZON_DAYS,
  dateLocale,
  formatDay,
  monthGrid,
  monthStart,
  todayKey,
} from "@/lib/calendar";
import { haptic } from "@/lib/telegram";

// One month of the availability calendar. "pick": a guest chooses a free day
// (busy days are disabled). "edit": a manager taps days to mark them busy or
// free. The same grid serves the light site and the dark admin panel.

type Variant = "site" | "admin";

const LOOK: Record<
  Variant,
  {
    head: string;
    nav: string;
    week: string;
    free: string;
    busy: string;
    selected: string;
    off: string;
    today: string;
  }
> = {
  site: {
    head: "serif text-[1.25rem] text-ink capitalize",
    nav: "text-ink-muted hover:text-ink disabled:opacity-25",
    week: "text-ink-muted",
    free: "text-ink hover:bg-paper-3",
    busy: "text-ink-muted/60 line-through decoration-ink-muted/50",
    selected: "bg-brand text-paper",
    off: "text-ink-muted/30",
    today: "after:bg-brand",
  },
  admin: {
    head: "text-[12px] uppercase tracking-[0.18em] text-ivory capitalize",
    nav: "text-ivory/60 hover:text-gold disabled:opacity-25",
    week: "text-ivory/40",
    free: "text-ivory hover:bg-ivory/10",
    busy: "bg-gold text-onyx",
    selected: "bg-gold text-onyx",
    off: "text-ivory/20",
    today: "after:bg-gold",
  },
};

export function AvailabilityCalendar({
  busy,
  mode,
  selected,
  onDay,
  locale,
  variant = "site",
  labels,
}: {
  busy: ReadonlySet<string>;
  mode: "pick" | "edit";
  selected?: string | null;
  onDay: (day: string) => void;
  locale: string;
  variant?: Variant;
  labels: { prev: string; next: string; free: string; busy: string };
}) {
  const look = LOOK[variant];
  const today = useMemo(() => todayKey(), []);
  const last = addDays(today, CALENDAR_HORIZON_DAYS - 1);
  const first = monthStart(today);
  const lastMonth = monthStart(last);
  const [month, setMonth] = useState(() => (selected ? monthStart(selected) : first));
  const weeks = useMemo(() => monthGrid(month), [month]);
  const intlLocale = dateLocale(locale);
  // "Октябрь 2026" (the locale's own "month year" adds "г." in Russian).
  const title = `${new Date(`${month}T12:00:00Z`).toLocaleDateString(intlLocale, {
    month: "long",
    timeZone: "UTC",
  })} ${month.slice(0, 4)}`;
  // 2 Jan 2023 was a Monday.
  const weekdays = Array.from({ length: 7 }, (_, i) =>
    new Date(Date.UTC(2023, 0, 2 + i, 12)).toLocaleDateString(intlLocale, {
      weekday: "short",
      timeZone: "UTC",
    }),
  );

  return (
    <div>
      <div className="flex items-center justify-between mb-3">
        <button
          type="button"
          onClick={() => {
            haptic.select();
            setMonth(monthStart(month, -1));
          }}
          disabled={month <= first}
          aria-label={labels.prev}
          className={`w-11 h-11 grid place-items-center transition-colors ${look.nav}`}
        >
          <ChevronLeft className="w-4 h-4 rtl:rotate-180" strokeWidth={1.5} aria-hidden="true" />
        </button>
        <span className={look.head} aria-live="polite">
          {title}
        </span>
        <button
          type="button"
          onClick={() => {
            haptic.select();
            setMonth(monthStart(month, 1));
          }}
          disabled={month >= lastMonth}
          aria-label={labels.next}
          className={`w-11 h-11 grid place-items-center transition-colors ${look.nav}`}
        >
          <ChevronRight className="w-4 h-4 rtl:rotate-180" strokeWidth={1.5} aria-hidden="true" />
        </button>
      </div>

      <table className="w-full table-fixed border-collapse" role="grid" aria-label={title}>
        <thead>
          <tr>
            {weekdays.map((w) => (
              <th
                key={w}
                scope="col"
                className={`pb-2 text-[10.5px] font-normal uppercase tracking-[0.08em] ${look.week}`}
              >
                {w}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {weeks.map((week, wi) => (
            <tr key={wi}>
              {week.map((d, di) => {
                if (!d) return <td key={di} />;
                const outside = d < today || d > last;
                const isBusy = busy.has(d);
                const isSelected = mode === "pick" && selected === d;
                const disabled = outside || (mode === "pick" && isBusy);
                const state = outside
                  ? look.off
                  : isSelected
                    ? look.selected
                    : isBusy
                      ? look.busy
                      : look.free;
                const status = outside ? "" : isBusy ? labels.busy : labels.free;
                return (
                  <td key={d} className="p-[2px]">
                    <button
                      type="button"
                      disabled={disabled}
                      onClick={() => {
                        haptic.select();
                        onDay(d);
                      }}
                      aria-label={`${formatDay(d, locale, true)}${status ? `, ${status}` : ""}`}
                      aria-pressed={mode === "pick" ? isSelected : isBusy}
                      className={`relative w-full h-10 text-[13px] tabular-nums rounded-[3px] transition-colors disabled:cursor-default ${state} ${
                        d === today
                          ? `after:absolute after:bottom-1.5 after:left-1/2 after:-translate-x-1/2 after:w-1 after:h-1 after:rounded-full ${
                              isSelected || (variant === "admin" && isBusy)
                                ? "after:bg-current"
                                : look.today
                            }`
                          : ""
                      }`}
                    >
                      {Number(d.slice(8))}
                    </button>
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
