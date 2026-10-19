import { useNavigate } from "@tanstack/react-router";
import { FileText, MapPin, Search, UserRound } from "lucide-react";
import { useEffect, useId, useMemo, useRef, useState } from "react";
import { useI18n } from "@/lib/i18n";
import { haptic, useBackButton } from "@/lib/telegram";
import { useCatalogWithClosed } from "@/lib/useClosedCatalog";
import { useRecent } from "@/lib/recent";
import { PALETTE_OPEN_EVENT, paletteResults, type PaletteItem } from "@/lib/command-palette";

const TXT: Record<string, { placeholder: string; empty: string; label: string; hint: string }> = {
  ru: {
    placeholder: "Имя, город или раздел…",
    empty: "Ничего не нашлось",
    label: "Быстрый поиск",
    hint: "↑↓ выбрать · Enter открыть · Esc закрыть",
  },
  en: {
    placeholder: "Name, city or page…",
    empty: "Nothing found",
    label: "Quick search",
    hint: "↑↓ select · Enter open · Esc close",
  },
  ar: {
    placeholder: "اسم أو مدينة أو قسم…",
    empty: "لا نتائج",
    label: "بحث سريع",
    hint: "↑↓ للاختيار · Enter للفتح · Esc للإغلاق",
  },
};

function typingInField(target: EventTarget | null): boolean {
  const el = target as HTMLElement | null;
  return !!el && (el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName));
}

/** Global ⌘K / Ctrl+K (and "/") quick search. Mounted once in the root. */
export function CommandPalette() {
  const [open, setOpen] = useState(false);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setOpen((v) => !v);
      } else if (e.key === "/" && !e.metaKey && !e.ctrlKey && !typingInField(e.target)) {
        e.preventDefault();
        setOpen(true);
      }
    };
    const onOpen = () => setOpen(true);
    window.addEventListener("keydown", onKey);
    window.addEventListener(PALETTE_OPEN_EVENT, onOpen);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener(PALETTE_OPEN_EVENT, onOpen);
    };
  }, []);

  // The catalogue is read only while the palette is open.
  return open ? <Palette onClose={() => setOpen(false)} /> : null;
}

const ICON = { profile: UserRound, city: MapPin, page: FileText } as const;

function Palette({ onClose }: { onClose: () => void }) {
  const { locale } = useI18n();
  const T = TXT[locale] ?? TXT.en;
  const nav = useNavigate();
  const { profiles } = useCatalogWithClosed();
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  const listId = useId();
  const recent = useRecent();
  const results = useMemo(
    () => paletteResults(query, profiles, locale, 8, recent),
    [query, profiles, locale, recent],
  );

  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    input.current?.focus();
    return () => previous?.focus?.();
  }, []);
  useEffect(() => setActive(0), [query]);
  // Telegram's Back closes the search instead of leaving the screen under it.
  useBackButton(onClose);

  const go = (item: PaletteItem) => {
    haptic.tap();
    onClose();
    if (item.kind === "profile") void nav({ to: "/profiles/$id", params: { id: item.id } });
    else if (item.kind === "city") void nav({ to: "/cities/$slug", params: { slug: item.slug } });
    else void nav({ to: item.to });
  };

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      onClose();
    } else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      const n = results.length;
      if (n) setActive((i) => (i + (e.key === "ArrowDown" ? 1 : n - 1)) % n);
    } else if (e.key === "Enter" && results[active]) {
      e.preventDefault();
      go(results[active]);
    } else if (e.key === "Tab") {
      e.preventDefault();
    }
  };

  return (
    <div className="palette-backdrop" onMouseDown={onClose}>
      <div
        role="dialog"
        aria-modal="true"
        aria-label={T.label}
        className="palette"
        onMouseDown={(e) => e.stopPropagation()}
        onKeyDown={onKeyDown}
      >
        <div className="palette-field">
          <Search aria-hidden="true" />
          <input
            ref={input}
            value={query}
            onChange={(e) => setQuery(e.target.value.slice(0, 80))}
            placeholder={T.placeholder}
            aria-label={T.label}
            role="combobox"
            aria-expanded="true"
            aria-controls={listId}
            aria-activedescendant={results[active] ? `${listId}-${active}` : undefined}
            autoComplete="off"
            spellCheck={false}
          />
          <kbd>Esc</kbd>
        </div>
        <ul id={listId} role="listbox" className="palette-list">
          {results.length === 0 && <li className="palette-empty">{T.empty}</li>}
          {results.map((item, i) => {
            const Icon = ICON[item.kind];
            return (
              <li
                key={item.key}
                id={`${listId}-${i}`}
                role="option"
                aria-selected={i === active}
                className="palette-item"
                onMouseMove={() => setActive(i)}
                onClick={() => go(item)}
              >
                <Icon aria-hidden="true" />
                <span className="palette-label">{item.label}</span>
                <span className="palette-sub">{item.sub}</span>
              </li>
            );
          })}
        </ul>
        <p className="palette-hint">{T.hint}</p>
      </div>
    </div>
  );
}
