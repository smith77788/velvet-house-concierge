// Input types that never raise the on-screen keyboard (date and time fields
// open the system picker instead).
const NO_KEYBOARD = new Set([
  "button",
  "checkbox",
  "color",
  "date",
  "datetime-local",
  "file",
  "hidden",
  "image",
  "month",
  "radio",
  "range",
  "reset",
  "submit",
  "time",
  "week",
]);

type FocusTarget = {
  tagName?: string;
  type?: string;
  readOnly?: boolean;
  disabled?: boolean;
  isContentEditable?: boolean;
};

/** True for a focused element that raises the on-screen keyboard. */
export function raisesKeyboard(el: FocusTarget | Element | null | undefined): boolean {
  if (!el) return false;
  const f = el as FocusTarget;
  if (f.isContentEditable) return true;
  const tag = f.tagName?.toUpperCase();
  if (tag !== "INPUT" && tag !== "TEXTAREA") return false;
  if (f.readOnly || f.disabled) return false;
  return tag === "TEXTAREA" || !NO_KEYBOARD.has((f.type ?? "text").toLowerCase());
}

let tracking = false;

/**
 * Mark <html data-typing> while a text field has focus. On phones the
 * keyboard shrinks the viewport, and bars pinned to its bottom (tab bar,
 * profile CTA) then ride on top of the keyboard and cover the field being
 * typed in; styles.css hides them on touch screens while the mark is set.
 * Registered once.
 */
export function trackTextEntry() {
  if (tracking || typeof document === "undefined") return;
  tracking = true;
  const root = document.documentElement;
  const sync = () => root.toggleAttribute("data-typing", raisesKeyboard(document.activeElement));
  document.addEventListener("focusin", sync);
  // Focus moving field to field fires focusout before focusin: read the
  // settled state on the next frame so the bars do not flash in between.
  document.addEventListener("focusout", () => window.requestAnimationFrame(sync));
  sync();
}
