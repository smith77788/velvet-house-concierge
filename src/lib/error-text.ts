// Turn a server-function error into a sentence the owner can act on. Input
// validation errors arrive as zod's JSON issue list and auth failures as bare
// codes; neither should reach a toast as is.

const CODES: Record<string, string> = {
  UNAUTHORIZED: "Сессия Telegram устарела — закройте приложение и откройте админку заново из бота",
  // Thrown both for owner-only actions and for a manager without the section's
  // right, so the text fits either case.
  FORBIDDEN: "Недостаточно прав для этого действия: доступ выдаёт владелец в разделе «Команда»",
  NO_DB: "База данных не подключена",
};

export function errorText(e: unknown, fallback = "Ошибка"): string {
  const msg = messageOf(e);
  if (!msg) return fallback;
  return knownText(msg) ?? msg;
}

/**
 * Like errorText, but for actions whose failures are not worded for the
 * owner: a stale session or missing right is still named, anything else
 * becomes the fallback instead of raw server text.
 */
export function errorTextOr(e: unknown, fallback: string): string {
  const msg = messageOf(e);
  return (msg && knownText(msg)) || fallback;
}

function messageOf(e: unknown): string {
  return e instanceof Error ? e.message.trim() : typeof e === "string" ? e.trim() : "";
}

function knownText(msg: string): string | null {
  if (CODES[msg]) return CODES[msg];
  if (msg.startsWith("[")) {
    try {
      const issues = JSON.parse(msg) as { message?: string; path?: unknown[] }[];
      if (Array.isArray(issues) && issues.length) {
        const first = issues[0];
        const field = Array.isArray(first.path)
          ? first.path.filter((p) => p !== "data").at(-1)
          : "";
        return `Проверьте данные${field ? ` (${String(field)})` : ""}: ${first.message ?? "неверное значение"}`;
      }
    } catch {
      /* not JSON — show as is */
    }
  }
  return null;
}
