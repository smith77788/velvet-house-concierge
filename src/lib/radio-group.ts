import type { KeyboardEvent } from "react";

/**
 * Keyboard support for button-based radio groups (role="radiogroup" with
 * role="radio" buttons), as in the WAI-ARIA radio group pattern: the group is
 * one Tab stop (the checked radio, see `radioTabIndex`) and the arrow keys move
 * the selection. Left/Right follow the reading direction (swapped in RTL).
 */

/** Index of the radio an arrow/Home/End key moves to, or null for other keys. */
export function nextRadioIndex(
  key: string,
  index: number,
  count: number,
  rtl = false,
): number | null {
  if (count <= 0) return null;
  switch (key) {
    case "ArrowDown":
      return (index + 1) % count;
    case "ArrowUp":
      return (index - 1 + count) % count;
    case "ArrowRight":
      return rtl ? (index - 1 + count) % count : (index + 1) % count;
    case "ArrowLeft":
      return rtl ? (index + 1) % count : (index - 1 + count) % count;
    case "Home":
      return 0;
    case "End":
      return count - 1;
    default:
      return null;
  }
}

/** onKeyDown for the radiogroup element: focus and select the next radio. */
export function onRadioGroupKeyDown(e: KeyboardEvent<HTMLElement>) {
  const radios = Array.from(
    e.currentTarget.querySelectorAll<HTMLElement>('[role="radio"]:not([disabled])'),
  );
  const index = radios.indexOf(e.target as HTMLElement);
  if (index < 0) return;
  const rtl = getComputedStyle(e.currentTarget).direction === "rtl";
  const next = nextRadioIndex(e.key, index, radios.length, rtl);
  if (next === null) return;
  e.preventDefault();
  radios[next].focus();
  if (next !== index) radios[next].click();
}

/**
 * Roving tabindex: only the checked radio is in the Tab order; with nothing
 * checked, the first one is.
 */
export function radioTabIndex(checked: boolean, index: number, anyChecked: boolean): 0 | -1 {
  return checked || (!anyChecked && index === 0) ? 0 : -1;
}
