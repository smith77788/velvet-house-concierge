# Velvet House — Telegram Bot

Launches the Velvet House **Mini App** and receives client inquiries.

## Why the reply-keyboard button matters

The Mini App submits inquiries with `Telegram.WebApp.sendData()`. Telegram only
allows `sendData` when the Mini App was opened from a **reply-keyboard button**
with a `web_app` field — not from the menu button or an inline button. This bot
therefore opens the app via `Keyboard().webApp(...)`. Keep it that way, or the
"Send request" action in the app will silently fall back to an on-screen
confirmation instead of reaching the bot.

## Setup

1. Create a bot with [@BotFather](https://t.me/BotFather) and copy the token.
2. Host the Mini App (this repository's build output) on an **HTTPS** URL.
   - `bun run build` → deploy (e.g. Cloudflare Pages/Workers, already configured
     via `wrangler.jsonc`), then use that https URL as `WEBAPP_URL`.
3. Configure env:
   ```bash
   cd bot
   cp .env.example .env   # fill BOT_TOKEN, WEBAPP_URL, ADMIN_CHAT_ID
   npm install
   npm start
   ```
4. In Telegram, open the bot and send `/start`, then tap **✦ Открыть Velvet House**.

## Optional: menu button

You can also set a persistent menu button that opens the app (via @BotFather →
_Bot Settings → Menu Button_, or `setChatMenuButton`). Note: inquiries opened
from the **menu button** cannot use `sendData` — for submitting requests, users
should open the app from the `/start` keyboard button. The app degrades
gracefully in other contexts (shows an in-app confirmation).

## Commands

- `/start` — greeting + launch button
- `/app` — launch button only

## How inquiries flow

Mini App form → `WebApp.sendData(JSON)` → bot `message:web_app_data` →
formatted card sent to `ADMIN_CHAT_ID` → client gets a confirmation reply.

## Webhook (production alternative to long polling)

`bot.js` uses long polling for simplicity. For webhooks, host the bot on a
server and replace `bot.start()` with grammY's `webhookCallback` behind your
HTTPS endpoint. See https://grammy.dev/guide/deployment-types
