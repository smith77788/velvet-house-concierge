# Invisible concierge and returning clients

## Vanishing chat (`/vanish`, menu «🫥 Исчезающий чат»)

A guest picks a timer (1 h, 6 h, 24 h) and every message in their chat with
the bot, theirs and ours, is deleted from Telegram on both sides once it is
that old. «🧹 Стереть сейчас» deletes everything queued at once.

- Code: `src/server/vanish.ts` (queue, timers), `src/bot/vanish.ts` (screen,
  sweep every minute under lock `job:vanish`).
- Outgoing messages are recorded by a transformer on the bot's API and by the
  raw Bot API senders (`dialogs`, `crm-plus`, `inquiry`, `guest-message`,
  `model-chat-delivery`). A new raw sender should call `noteBotSend()`.
- Telegram lets a bot delete private-chat messages only within 48 hours, so
  the longest timer is 24 h and older queue rows are dropped.
- Only the Telegram copies vanish. Requests and the CRM conversation follow
  the usual retention; the guest is told so on the screen.

## Private inline console

Typing `@<bot>` in any chat shows, above the invitation cards, a button with
the guest's latest request status that opens their room in the Mini App
(`/me`). Inline results are visible only to the person typing.

## Returning clients from the base (`src/server/recognition.ts`)

Personal invitation links for the base are «Возврат из базы»
(`docs/base-return.md`). This part joins a person's Telegram to their existing
card when they come to the bot on their own:

- **Phone**: menu «Ещё → ↩ Я уже был вашим гостем» asks for Telegram's own
  contact button. Exactly one card without Telegram holding that number is
  joined (status, history, manager kept). No match: nothing is stored.
- **@username**: a new bot user whose username matches a card without
  Telegram triggers a manager card «✓ Это он, объединить». Nothing is joined
  without that tap, because usernames change hands.
