/** An unreadable status or an unconfirmed card edit is not a successful restore. */
export async function recheckLeadBlockCard(
  observe: () => Promise<Date | null | undefined>,
  restore: () => Promise<boolean>,
  explainBlock: (at: Date) => string,
): Promise<string> {
  const at = await observe().catch(() => undefined);
  if (at === undefined)
    return "Не удалось проверить блокировку. Карточка не изменена. Попробуйте позже.";
  if (at) return explainBlock(at);
  if (await restore().catch(() => false))
    return "Подтверждённой блокировки этого бота нет. Карточка обновлена.";
  return "Обновление карточки не подтверждено. Откройте заявку заново.";
}
