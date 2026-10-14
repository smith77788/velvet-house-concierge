// Turn a server-function error into a sentence the owner can act on. Input
// validation errors arrive as zod's JSON issue list and auth failures as bare
// codes; neither should reach a toast as is.

const CODES: Record<string, string> = {
  UNAUTHORIZED: "Сессия Telegram устарела — закройте приложение и откройте админку заново из бота",
  FORBIDDEN: "Недостаточно прав: это действие доступно только владельцу",
  NO_DB: "База данных не подключена",
};

export function errorText(e: unknown, fallback = "Ошибка"): string {
  const msg = e instanceof Error ? e.message.trim() : typeof e === "string" ? e.trim() : "";
  if (!msg) return fallback;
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
  return msg;
}
