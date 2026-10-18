# Admin runbook

This is the day-to-day operating guide for the owner and Telegram admins. Admin authorization comes from the Telegram user ID in `ADMIN_IDS`; an empty or malformed value disables admin actions.

## Access and health

1. Open the bot and send `/start`.
2. Tap `⚙️ Админ-меню` or open the full admin app at `/admin` from the bot.
3. Use `/status` or `/healthz` when diagnosing the process. Use `/readyz` to verify that the
   database is reachable and the configured Telegram bot is polling before accepting traffic.

The web admin verifies Telegram Mini App `initData` on the server. A browser visit without valid Telegram launch data is not an admin session. If the page says access is denied, first check that the user ID is in `ADMIN_IDS`, then reopen the app from Telegram.

The bot and web server share one Railway process. `/healthz` answers when the web process is alive;
`/readyz` returns HTTP 503 when the database is unavailable or a configured bot is not polling.
Inspect Railway Deploy Logs for the redacted underlying error.

## Catalogue operations

### Import or edit a profile

Forward the complete channel post to the bot as an admin. The importer accepts text/caption, one
photo, or an album. It parses multilingual labels and free-form text, normalizes canonical fields,
retains safe body/additional parameters, removes contacts, links and prices, and shows a preview.

Use the preview buttons:

- `✅ Опубликовать` / `✅ Обновить` saves the canonical profile.
- `📝 В черновики` saves it hidden.
- `✏️ Изменить` edits supported fields.
- `🔒 Сразу в закрытый каталог` keeps it out of the public catalogue.
- `❌ Отмена` discards the draft.

An unknown city, age under 18, or other validation error must be fixed before publishing. Videos and non-image files are skipped and shown in the preview. Draft previews live only in process memory for 24 hours, so a restart requires forwarding the post again.

### Publish, hide, delete, and lead handling

The bot menu can list profiles, toggle visibility, mark featured/top, edit text/photos, announce a profile to the configured info channel, and delete a profile. The web admin exposes tabs for clients, profiles, leads, paid placement, trust, reports, settings, and localized texts.

Treat deletion as irreversible from the operator perspective: profile rows and photo rows are removed, and photo files must be cleaned up by the application. Keep an export/backup before bulk or uncertain changes. There is currently no general admin “undo last change” function.

For leads, move new requests to in-progress, add the operational follow-up in the client workflow, and close only after the request is complete. Closed leads with contact data are removed by the retention job after `LEAD_RETENTION_DAYS` (default 180; `0` disables deletion). Open leads are not removed by that job.

### Reports and auto-quarantine

Treat reports alleging a minor or missing consent as urgent. They enter the urgent moderation queue; a published self-placement listing may be auto-quarantined immediately. The abuse guard permits at most 10 automatic quarantines per hour. The final urgent escalation uses a two-reporter quorum from independent reporters. Keep the listing hidden while the case is unresolved, inspect the evidence, and record the owner decision. If the hourly cap is reached, the report is retained for manual review and must not be treated as clearance.

### Profile contacts and the client ⇄ model chat

- Contacts (Telegram, phone, WhatsApp, other) are a separate, private step of `/join` and are never
  part of the profile text. Admins see them on the moderation card, in **Размещ.** and in the
  profile editor (**Анкеты → Изменить → Контакты**), where they can also be added for the agency's
  own profiles. Visibility per profile: only shared by the model in the chat (default), shown to
  closed-club members on the profile page, or agency only.
- Clients press **Написать модели** on any published profile with the chat on, and write in the
  app (**Мои чаты**, the speech-bubble icon in the top bar, with an unread badge) or in the bot.
  Who answers: the model's account linked by invite, else the account that placed the profile
  through the bot, else the agency team (every admin gets the message in the bot and any of them
  may answer with Reply, «Ответить» or in the app). Neither side sees the other's Telegram
  account. Owners can share contacts, block a client, switch the chat off in `/my`, or report a
  conversation.
- To let a model answer an agency profile herself: **Анкеты → Изменить → Контакты → «Ссылка,
  чтобы модель отвечала сама»**. The one-time link (`?start=mi_…`) binds her Telegram account;
  open conversations move to her. **Отвязать** returns the chat to the agency.
- **Чаты** in `/admin` lists every conversation; complaints and messages flagged for explicit words
  or prices come first. A complaint also arrives in the bot with the transcript and
  close/no-violation buttons. Conversations quiet for `CHAT_RETENTION_DAYS` (default 180) are
  deleted; `/forget` erases a client's conversations.

## Settings and channels

Use the bot admin menu for contacts, brand text, source channel, info channel, and paid-placement prices. A value of `-` disables a configured channel. The bot must have the required permissions in the source/info channel for channel workflows to work.

The web admin can edit content/settings and localized text. Verify the preview after changing customer-facing copy; the app supports RU, EN, and AR, with RTL layout for Arabic.

## Routine checks

- Check `/healthz` after each deploy and after a Railway restart.
- Check `/status` if Telegram messages appear delayed or the bot seems silent.
- Check `DATABASE_URL` status before importing or changing catalogue data.
- Confirm the upload volume is mounted before accepting new photos.
- Review admin notifications for backup, error, payment, trust, and moderation failures.
- In the admin app open `Health & release control` after deploys: the read-only snapshot includes
  database, bot, relay, notification and profile-import queue health. A missing import table is
  reported as `INFO` until the first import initializes it; failed or stale imports are warnings.
- Keep one known-good encrypted `.vhb` backup and the matching password available to the owner.
- Before any restore, run `scripts/restore-backup.mjs --dry-run`; archive its provenance line (file name, SHA-256, format, version, creation time) with the incident.
- Restore only after explicit owner approval with `--apply`. Never use `--apply` against production as an exploratory undo: restore is additive and skips conflicting primary keys.

## Remaining roadmap gaps

The roadmap names a broad admin control plane. Several pieces are available in the web tabs now
(possible duplicates, trust, settings, feature flags, exports, audit, and the health panel), while
payment operations, full availability bulk editing, and a complete recovery drill still require
their own acceptance evidence. Use only the actual bot/web tabs and database-backed workflows
listed above; do not represent an in-progress item as a finished control.
