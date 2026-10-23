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

## Repeat evenings (kind `repeat`)

Guests with a completed evening (`leads` closed as `done`) come first in both
paths when their own rhythm says it is time: the average gap between their
evenings (30 days after the only one), kept within 7–90 days, and the last
evening within a year. Never more often than every 21 days, and after two
unopened reminders nothing until their next evening. The text names no model
(it shows in the phone's notification); after the person themselves opens the
link the bot shows their last choice and city, a button to that profile when
it is public, and asks for «как в прошлый раз» and the day. Managers get
«Постоянный гость вернулся по напоминанию» with the last choice. Guests with an
evening this year never get the «we renewed the service» text.
Results: the «Повтор через бота / Повтор лично» rows.
