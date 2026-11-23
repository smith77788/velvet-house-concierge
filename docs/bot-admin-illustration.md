# Administrative screen artwork

The admin home and owner settings show `public/bot-ui/admin-menu-v2.jpg`, a
generated, non-promotional illustration of inbox, dashboard and settings icons.
Its wide 3:1 format leaves room for controls on a phone. Captions remain actual
Telegram text, not text baked into the image. No generation key or runtime image
generation is required. The public asset must be served from the HTTPS origin
configured in `WEBAPP_URL`; deployment copies it with the other public assets.

`admin-illustration.ts` reuses Telegram photo identifiers per bot and asset URL.
Unavailable media or captions over 1024 source characters fall back to the
existing text renderer, with all controls and content intact. Change the asset
filename when replacing the artwork so Telegram does not reuse an old image.

`screen.ts` maintains one navigation screen in memory per private chat. Photo
captions can carry short answers and a Back button; longer answers replace the
photo with complete text. Back restores the original photo, caption entities
and controls. Explicit edits also register the screen after process restarts.

This is not chat-history erasure: Telegram can reject edits/deletions, and a
restart loses previously remembered IDs until the user taps a navigation
button again. Existing history is not scanned or purged. Kept messages, payment
receipts, replies to user messages and personal correspondence remain outside
the navigation lifecycle. No messages are sent to real users by tests.

Checks: `npx vitest run --project unit src/bot/admin-illustration.test.ts
src/bot/screen.test.ts src/bot/menu.test.ts` and `npm run typecheck`.
