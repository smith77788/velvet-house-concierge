# Return from the base («Возврат из базы»)

Admin tab «Возврат из базы» (permission `leads`). Code: `src/server/base-return.ts`,
bot: `src/bot/base-return.ts`, API: `src/lib/base-return.server.ts`,
UI: `src/components/admin/BaseReturnPanel.tsx`.

Every person of the agency's base (cards in «Клиенты» with an @username or a
phone, usually from the CRM import) gets a personal link
`t.me/<bot>?start=hi_<token>`, delivered only where Telegram allows:

- **Bot** — people who opened this bot before. The owner presses «Отправить»;
  at most `BOT_DAILY` (150) a day, each message has «Не писать мне».
- **Manager** — everyone else. Each manager gets up to `MANUAL_DAILY` (25) a day
  with a ready text; «Открыть чат» opens `t.me/<username>?text=…` (the text is
  typed in) or `t.me/+<phone>` (the text is copied). The manager sends it from
  their own Telegram and marks «Отправил», «Пропустить» or «Ответил «нет»».

Never offered: stopped the bot, «Не писать мне» / «нет» (for good), the
welcome series' «Не присылать», the marketing stop list, an open request,
active in the bot in the last 14 days, offered in the last 60 days.

Opening the link greets the person by name only when Telegram confirms it is
them (same Telegram ID or the same @username); a forwarded link gets a neutral
greeting and the managers are warned. Managers are notified at the first open.
Results (sent → opened → request → paid access, declined, blocked) for 90 days
are in the tab. Touches are recorded as the source `base_return`.

Table `base_invites` (cascades with the client card, so erasure removes it).
