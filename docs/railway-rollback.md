# Railway rollback procedure

Use this procedure when a release causes an outage, bot conflict, broken migrations, incorrect access, or unsafe catalogue behavior. Rollback is an operational action; it is not a substitute for correcting an already-written data error.

## Triage first

1. Open the current Railway deployment and Deploy Logs.
2. Check `https://<domain>/healthz`.
3. If the web server is healthy but the bot is not, inspect `bot.started`, `bot.polling`, `lastError`, `BOT_TOKEN`, and replica count before rolling back.
4. If the service is repeatedly restarting, stop making admin data changes and record the deployment commit and time.
5. For a payment or data-integrity incident, preserve charge IDs, profile IDs, lead IDs, and relevant log timestamps before changing anything.

## Code rollback

1. Identify the last known-good commit that passed the release checklist.
2. In Railway, redeploy that known-good commit or roll back the deployment through the Railway deployment controls.
3. Keep exactly one replica while the bot uses long polling.
4. Watch the new deployment until the healthcheck passes and the logs show webhook cleared, polling started, and the bot username.
5. Re-run `/healthz`, `/status`, `/start`, a harmless catalogue read, and (if relevant) the affected payment/import workflow.
6. Record the rollback commit, reason, time, and follow-up issue. Do not force-push or rewrite history to hide the failed release.

## Database and uploads

Application schema setup is additive/idempotent at boot, but a code rollback does not undo already-applied schema changes or data writes. Do not run destructive SQL as an improvised rollback. If data is wrong, stop and use an owner-approved recovery plan.

Daily encrypted database backups are sent to `ADMIN_IDS` when `BACKUP_PASSWORD`, `BOT_TOKEN`, `DATABASE_URL`, and admins are configured. The `.vhb` backup contains database tables but not uploaded photos; photos remain on `UPLOAD_DIR`. Keep the matching password separately from the Telegram file.

To restore into a disposable or empty database, initialize the app once so tables exist, then run from the project directory:

```bash
DATABASE_URL=postgres://… BACKUP_PASSWORD=… node scripts/restore-backup.mjs trump-curves-backup-YYYY-MM-DD.vhb
```

The restore script skips existing records, so it is not a general point-in-time replacement. Validate the target database and backup contents before use. Do not point it at production unless the owner has approved the recovery plan and the target is known to be safe.

## Bot-specific recovery

- `409 Conflict`: set Railway replicas to 1, stop any local process using the same `BOT_TOKEN`, and ensure no webhook/second poller is active.
- `BOT_TOKEN not set`: restore the variable and redeploy/restart.
- `ADMIN_IDS` empty: restore the correct numeric IDs; the bot can still receive ordinary traffic, but admin commands and notifications are disabled.
- `dbAvailable: false`: restore `DATABASE_URL` and verify the Postgres service/network before retrying imports or payments.
- Upload errors after deploy: verify the persistent volume and `UPLOAD_DIR`; do not assume a code rollback restores missing files.

## What rollback cannot fix

Rollback does not reverse Telegram payments, refunds, sent messages, published channel announcements, deleted files, or records written by the failed version. Handle those as separate incident actions and document every manual correction. There is currently no one-click application rollback for the last admin change.
