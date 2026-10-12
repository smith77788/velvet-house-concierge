import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { CheckCircle2, ChevronDown, Circle, Rocket } from "lucide-react";
import { adminLaunchChecklist } from "@/lib/launch.server";

/**
 * "Ready to launch?" at the top of the admin: what still stops guests from
 * finding us, trusting us, writing and paying, with how to fix each item.
 * Folds to one line once everything is done.
 */
export function LaunchPanel({ initData }: { initData: () => string }) {
  const { data } = useQuery({
    queryKey: ["admin-launch"],
    queryFn: () => adminLaunchChecklist({ data: { initData: initData() } }),
    staleTime: 60_000,
  });
  const [open, setOpen] = useState<boolean | null>(null);
  if (!data) return null;
  const todo = data.filter((i) => !i.ok);
  const mustLeft = todo.filter((i) => i.level === "must").length;
  const expanded = open ?? todo.length > 0;

  return (
    <section className="bg-card gold-border p-4 mt-4" aria-labelledby="launch-title">
      <button
        type="button"
        className="w-full flex items-center gap-2 text-start"
        aria-expanded={expanded}
        onClick={() => setOpen(!expanded)}
      >
        <Rocket className="w-4 h-4 text-gold shrink-0" aria-hidden="true" />
        <span id="launch-title" className="text-ivory text-[14px] flex-1">
          Готовность к запуску: {data.length - todo.length} из {data.length}
          {mustLeft > 0 && (
            <span className="text-gold"> · важных пунктов осталось: {mustLeft}</span>
          )}
          {!todo.length && <span className="text-ivory/60"> · всё готово</span>}
        </span>
        <ChevronDown
          className={`w-4 h-4 text-ivory/60 transition-transform ${expanded ? "rotate-180" : ""}`}
          aria-hidden="true"
        />
      </button>
      {expanded && (
        <ul className="mt-3 space-y-2.5">
          {[...todo, ...data.filter((i) => i.ok)].map((i) => (
            <li key={i.id} className="flex gap-2.5 text-[13px]">
              {i.ok ? (
                <CheckCircle2 className="w-4 h-4 mt-0.5 shrink-0 text-gold/70" aria-hidden="true" />
              ) : (
                <Circle
                  className={`w-4 h-4 mt-0.5 shrink-0 ${i.level === "must" ? "text-gold" : "text-ivory/50"}`}
                  aria-hidden="true"
                />
              )}
              <div>
                <p className={i.ok ? "text-ivory/60" : "text-ivory"}>
                  {i.title}
                  {!i.ok && i.level === "must" && (
                    <span className="ms-2 text-[10px] uppercase tracking-[0.15em] text-gold">
                      важно
                    </span>
                  )}
                  <span className="sr-only">{i.ok ? " — готово" : " — не готово"}</span>
                </p>
                {!i.ok && <p className="mt-0.5 text-ivory/70 leading-relaxed">{i.fix}</p>}
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
