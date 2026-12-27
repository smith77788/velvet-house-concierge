// Telegram's answers that mean «this person cannot get our messages»: they
// stopped (blocked) the bot, deleted the account, or the chat does not exist
// for the bot. Shared by the grammY transformer and the plain Bot API sends on
// the server, so both mark the guest the same way.

export function isUnreachableDescription(code: number | undefined, description = ""): boolean {
  if (code === 403) return /blocked by the user|user is deactivated/i.test(description);
  if (code === 400) return /chat not found|user not found/i.test(description);
  return false;
}

export type DeliveryFailure = "blocked" | "chat_not_found" | "deactivated" | "temporary" | "other";

export function classifyDeliveryFailure(code?: number, description = ""): DeliveryFailure {
  if (code === 403 && /blocked by the user/i.test(description)) return "blocked";
  if (code === 403 && /user is deactivated/i.test(description)) return "deactivated";
  if (code === 400 && /chat not found|user not found/i.test(description)) return "chat_not_found";
  if (code === undefined || code === 429 || code >= 500) return "temporary";
  return "other";
}

export function deliveryFailureOf(error: unknown): DeliveryFailure {
  const e = error as {
    error_code?: number;
    status?: number;
    description?: string;
    deliveryFailure?: DeliveryFailure;
  } | null;
  return e?.deliveryFailure ?? classifyDeliveryFailure(e?.error_code ?? e?.status, e?.description);
}

/** Numeric Bot API identity only, never the secret portion of a token. */
export function botIdFromToken(token?: string): number | null {
  const match = /^(\d+):/.exec(token?.trim() ?? "");
  const id = match ? Number(match[1]) : 0;
  return Number.isSafeInteger(id) && id > 0 ? id : null;
}

export function deliveryFailureText(error: unknown, botUsername?: string): string {
  const kind = deliveryFailureOf(error);
  const bot = botUsername ? `@${botUsername}` : "этого бота";
  if (kind === "blocked")
    return `Есть подтверждение блокировки ${bot}. Доставка через других ботов не подтверждена. Ответ сохранён.`;
  if (kind === "chat_not_found")
    return `Telegram не дал доступ к чату для ${bot}. Причина недоступности не подтверждена. Ответ сохранён и ждёт клиента в приложении («Чаты» → менеджер).`;
  if (kind === "deactivated")
    return "Аккаунт клиента удалён или деактивирован. Ответ сохранён в карточке.";
  if (kind === "temporary")
    return "Временный сбой Telegram или сети. Доставка не подтверждена; проверьте диалог перед повтором. Ответ сохранён.";
  return "Telegram отклонил отправку. Блокировка клиента не подтверждена. Ответ сохранён в карточке.";
}
