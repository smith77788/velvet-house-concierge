// Navigation of the admin panel: a grouped sidebar on wide screens and, on a
// phone, a sticky bar with the current section that drops down the full list
// of sections. Each section has a plain one-line description, so the owner and
// managers always see where they are and what a section is for.
import { useEffect, useRef, useState } from "react";
import { ChevronDown } from "lucide-react";
import { haptic } from "@/lib/telegram";
import type { Attention, Tab, TabDef } from "./admin-shell-model";

type Group = "home" | "work" | "catalog" | "manage";

/** Sections whose counters are people waiting for a manager, not tasks. */
const GUEST_TABS: ReadonlySet<Tab> = new Set<Tab>(["inbox", "leads"]);

const GROUP_LABEL: Record<Group, string> = {
  home: "",
  work: "Работа с клиентами",
  catalog: "Каталог",
  manage: "Управление",
};

function CountBadge({ n, active }: { n?: number; active?: boolean }) {
  if (!n) return null;
  return (
    <span
      className={`ms-auto min-w-5 h-5 px-1.5 grid place-items-center rounded-full text-[0.6875rem] font-semibold tabular-nums ${
        active ? "bg-brand text-paper" : "bg-brand/90 text-paper"
      }`}
      aria-label={`ждут: ${n}`}
    >
      {n > 99 ? "99+" : n}
    </span>
  );
}

function grouped(tabs: TabDef[]): { group: Group; items: TabDef[] }[] {
  const out: { group: Group; items: TabDef[] }[] = [];
  for (const t of tabs) {
    const last = out[out.length - 1];
    if (last?.group === t.group) last.items.push(t);
    else out.push({ group: t.group, items: [t] });
  }
  return out;
}

export function AdminNav({
  tabs,
  current,
  counts,
  onGo,
}: {
  tabs: TabDef[];
  current: Tab | undefined;
  counts: Attention;
  onGo: (tab: Tab) => void;
}) {
  const [open, setOpen] = useState(false);
  const cur = tabs.find((t) => t.id === current);
  const groups = grouped(tabs);
  // Guests waiting (unanswered messages and new requests) are counted apart
  // from technical work such as health warnings or moderation, so «ждут
  // ответа» only ever means people. On «Входящие» new requests are already
  // in view, so neither guest count is repeated there.
  const onInbox = current === "inbox";
  const waiting = tabs.reduce(
    (sum, t) =>
      sum + (GUEST_TABS.has(t.id) && !onInbox && t.id !== current ? (counts[t.id] ?? 0) : 0),
    0,
  );
  const otherWork = tabs.reduce(
    (sum, t) => sum + (!GUEST_TABS.has(t.id) && t.id !== current ? (counts[t.id] ?? 0) : 0),
    0,
  );

  const wrap = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    // Close on a tap anywhere outside the bar and its list.
    const onDown = (e: PointerEvent) => {
      if (wrap.current && !wrap.current.contains(e.target as Node)) setOpen(false);
    };
    window.addEventListener("keydown", onKey);
    document.addEventListener("pointerdown", onDown);
    return () => {
      window.removeEventListener("keydown", onKey);
      document.removeEventListener("pointerdown", onDown);
    };
  }, [open]);

  const pick = (t: Tab) => {
    setOpen(false);
    onGo(t);
    window.scrollTo({ top: 0 });
  };

  const item = (t: TabDef, roomy: boolean) => {
    const active = t.id === current;
    const Icon = t.icon;
    return (
      <li key={t.id}>
        <button
          type="button"
          onClick={() => pick(t.id)}
          aria-current={active ? "page" : undefined}
          className={`w-full flex items-center gap-3 rounded-xl text-start transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand ${
            roomy ? "px-3 py-2.5" : "px-3 h-10"
          } ${
            active
              ? "bg-brand-tint text-brand-2 border border-gold-line"
              : "border border-transparent text-ink-2 hover:bg-paper-2 hover:text-ink"
          }`}
        >
          <Icon
            className="w-[1.125rem] h-[1.125rem] shrink-0"
            strokeWidth={1.6}
            aria-hidden="true"
          />
          <span className="min-w-0 flex-1">
            <span className="block text-[0.875rem] font-medium leading-tight">{t.label}</span>
            {roomy && (
              <span className="block mt-0.5 text-[0.75rem] leading-snug text-ink-muted">
                {t.desc}
              </span>
            )}
          </span>
          <CountBadge n={counts[t.id]} active={active} />
        </button>
      </li>
    );
  };

  return (
    <>
      {/* Phone and tablet: the current section; tapping it drops the full list
          right under the bar. The list is positioned against the sticky bar
          itself, not the viewport, so an ancestor with a transform or a
          backdrop-filter can't push it to the bottom of the page. */}
      <div
        ref={wrap}
        className="lg:hidden sticky z-30 -mx-5 md:-mx-8 px-5 md:px-8 py-2.5 mb-4 surface-blur border-b border-line"
        style={{ top: "calc(var(--topbar-h) + var(--safe-top))" }}
      >
        <button
          type="button"
          onClick={() => {
            haptic.tap();
            setOpen((v) => !v);
          }}
          aria-haspopup="true"
          aria-expanded={open}
          aria-controls="admin-sections"
          className="w-full flex items-center gap-3 h-12 px-3.5 rounded-xl border border-line-strong bg-card text-start"
        >
          {cur && (
            <cur.icon
              className="w-5 h-5 text-brand shrink-0"
              strokeWidth={1.6}
              aria-hidden="true"
            />
          )}
          <span className="min-w-0 flex-1">
            <span className="block text-[0.6875rem] text-ink-muted leading-none">Раздел</span>
            <span className="block mt-1 text-[0.9375rem] font-medium text-ink leading-none truncate">
              {cur?.label ?? "Разделы"}
            </span>
          </span>
          {waiting > 0 ? (
            <span className="text-[0.75rem] text-brand-2 tabular-nums">ждут ответа: {waiting}</span>
          ) : otherWork > 0 ? (
            <span className="text-[0.75rem] text-ink-muted tabular-nums">
              ещё дела: {otherWork}
            </span>
          ) : null}
          <span className="inline-flex items-center gap-1 text-[0.8125rem] text-ink-muted">
            Все
            <ChevronDown
              className={`w-4 h-4 transition-transform ${open ? "rotate-180" : ""}`}
              aria-hidden="true"
            />
          </span>
        </button>

        {open && (
          <nav
            id="admin-sections"
            aria-label="Разделы админки"
            className="absolute inset-x-5 md:inset-x-8 top-full mt-1.5 overflow-y-auto overscroll-contain rounded-2xl border border-line-strong bg-paper p-2 shadow-[0_24px_48px_-12px_rgb(0_0_0/0.8)]"
            style={{
              maxHeight:
                "calc(100dvh - var(--topbar-h) - var(--safe-top) - var(--safe-bottom, 0px) - 6.5rem)",
            }}
          >
            {groups.map((g) => (
              <div key={g.group} className="mb-2 last:mb-0">
                {GROUP_LABEL[g.group] && (
                  <p className="px-3 pt-1.5 mb-1 text-[0.6875rem] uppercase tracking-[0.14em] text-ink-muted">
                    {GROUP_LABEL[g.group]}
                  </p>
                )}
                <ul className="space-y-1">{g.items.map((t) => item(t, true))}</ul>
              </div>
            ))}
          </nav>
        )}
      </div>

      {/* Wide screens: a sidebar that stays in view. */}
      <nav
        className="hidden lg:block sticky self-start"
        style={{ top: "calc(var(--topbar-h) + var(--safe-top) + 1rem)" }}
        aria-label="Разделы админки"
      >
        {groups.map((g) => (
          <div key={g.group} className="mb-4">
            {GROUP_LABEL[g.group] && (
              <p className="px-3 mb-1.5 text-[0.6875rem] uppercase tracking-[0.14em] text-ink-muted">
                {GROUP_LABEL[g.group]}
              </p>
            )}
            <ul className="space-y-0.5">{g.items.map((t) => item(t, false))}</ul>
          </div>
        ))}
      </nav>
    </>
  );
}

/** Title and purpose of the open section. */
export function SectionHead({ tab }: { tab: TabDef }) {
  return (
    <div className="mb-4">
      <h2 className="font-serif text-[1.625rem] leading-tight text-ink">{tab.label}</h2>
      <p className="mt-1 text-[0.8125rem] leading-relaxed text-ink-muted">{tab.desc}</p>
    </div>
  );
}
