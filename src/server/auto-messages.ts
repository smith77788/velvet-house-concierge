import { getSettings } from "./db";

// Everything the bot writes to guests on its own, in one place the owner can
// see in the admin: what goes out and when, on/off, and the Russian text of
// the status messages (the English and Arabic ones stay as written).

/** Status messages whose Russian text the owner may rewrite. */
export const EDITABLE_TEXT_KEYS = [
  "received",
  "price_requested",
  "in_progress",
  "lost",
  "closed",
  "eve",
  "wait",
  "wait_night",
  "rebook",
  "review_invite",
  "offhours",
] as const;
export type EditableTextKey = (typeof EDITABLE_TEXT_KEYS)[number];

/** Series and reminders the owner may switch off (setting value "0"). */
export const TOGGLE_KEYS = [
  "welcome_series",
  "form_followup",
  "eve_reminder",
  "winback",
  "newcomer_digest",
  "warm_signals",
  "return_signals",
  "vault_deleted_notice",
  "smart_tags",
  "wait_notice",
  "silent_notice",
  "rebook_invite",
  "repeat_auto",
  "review_request",
  "birthday_greeting",
  "model_weekly",
  "fading_models",
] as const;
export type ToggleKey = (typeof TOGGLE_KEYS)[number];

/** The out-of-hours reply lives with the CRM settings, where it always did. */
export const textSettingKey = (key: EditableTextKey) =>
  key === "offhours" ? "crm_offhours_text" : `auto_text_${key}`;

let overrides: Partial<Record<EditableTextKey, string>> = {};
let loadedAt = 0;
let loading: Promise<void> | null = null;

/** Re-read the owner's texts (settings are cached for a short while anyway). */
export function refreshAutoTexts(): Promise<void> {
  if (Date.now() - loadedAt < 15_000) return Promise.resolve();
  // Through a promise: a settings read that throws must never stop a message.
  loading ??= Promise.resolve()
    .then(() => getSettings())
    .then((s) => {
      const next: Partial<Record<EditableTextKey, string>> = {};
      for (const key of EDITABLE_TEXT_KEYS) {
        const v = s[textSettingKey(key)]?.trim();
        if (v) next[key] = v;
      }
      overrides = next;
      loadedAt = Date.now();
    })
    .catch(() => {})
    .finally(() => {
      loading = null;
    });
  return loading;
}

/**
 * The owner's Russian text for this message, or null to use the default.
 * The owner types plain text; for a message sent as Telegram HTML (most of
 * them) it is escaped, so a stray "<" can't break the send.
 */
export function autoTextOverride(
  key: EditableTextKey,
  lang: "ru" | "en" | "ar",
  html = true,
): string | null {
  if (lang !== "ru") return null;
  void refreshAutoTexts();
  const v = overrides[key];
  if (!v) return null;
  return html ? v.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;") : v;
}

/**
 * Fill {name} placeholders. A part in square brackets stays only when every
 * placeholder in it has a value: "[ (мы на связи {часы})]" disappears when the
 * hours are not set, instead of leaving "( )" in the message.
 */
export function fillAuto(text: string, vars: Record<string, string | null | undefined>): string {
  const known = (n: string) => Object.prototype.hasOwnProperty.call(vars, n);
  const has = (n: string) => !!vars[n]?.trim();
  return text
    .replace(/\[([^[\]]*)\]/g, (_m, part: string) =>
      [...part.matchAll(/\{([^{}\s]+)\}/g)].some((m) => known(m[1]) && !has(m[1])) ? "" : part,
    )
    .replace(/\{([^{}\s]+)\}/g, (m, n: string) => (known(n) ? (vars[n]?.trim() ?? "") : m))
    .replace(/[ \t]{2,}/g, " ")
    .replace(/ +([,.!?:;])/g, "$1")
    .trim();
}

/** Forget the cached texts (after the owner saved one). */
export function dropAutoTexts(): void {
  overrides = {};
  loadedAt = 0;
}

export async function autoMessageEnabled(key: ToggleKey): Promise<boolean> {
  const s = await Promise.resolve()
    .then(() => getSettings())
    .catch(() => ({}) as Record<string, string>);
  return (s[key] ?? "").trim() !== "0";
}
