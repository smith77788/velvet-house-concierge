# Release checklist

Use this checklist for every production release. The application is deployed as one Railway service: the Nitro web server and the Telegram long-polling bot start in the same process.

## Before merge

- [ ] Confirm the change has acceptance criteria and a documented rollback.
- [ ] Confirm no secrets, real client data, real identity documents, or production database URLs are in the diff.
- [ ] Review the diff for unintended changes: `git status --short`, `git diff --stat`, and `git diff`.
- [ ] Run `bun install --frozen-lockfile`.
- [ ] Run `bun run typecheck`.
- [ ] Run `bun run lint`.
- [ ] Run `bun run test`.
- [ ] Run `bun run build`.
- [ ] If parser code changed, run `bun run qa:parser-fixtures`.
- [ ] If the built server can be started locally, run `bun run qa:smoke http://localhost:4173` against it.
- [ ] Review the screenshots from the CI visual harness for LTR and RTL at 360, 390, 412, 768, 1024, and 1440 CSS pixels.
- [ ] For database changes, run the suite with a disposable `TEST_DATABASE_URL` PostgreSQL database.

The complete release gate is also described in [`release-gate.md`](release-gate.md). Do not use a production database for tests.

## Railway preflight

- [ ] `BOT_TOKEN` is set and belongs to the intended bot.
- [ ] `ADMIN_IDS` contains at least one correct numeric Telegram user ID.
- [ ] `WEBAPP_URL` is the public HTTPS app URL.
- [ ] `DATABASE_URL` points to the intended Railway Postgres instance.
- [ ] `UPLOAD_DIR` is on a persistent Railway volume (production default: `/data/uploads`).
- [ ] `BACKUP_PASSWORD` is set, stored separately from Telegram backup files, and is at least 12 characters.
- [ ] `ERROR_ALERTS` and `BACKUP_TO_TELEGRAM` have the intended values; setting either to `0` disables that function.
- [ ] There is exactly one Railway replica for the bot token. Long polling with multiple replicas causes Telegram `409 Conflict`.
- [ ] The previous encrypted backup has been downloaded or is otherwise recoverable before a high-risk release.
- [ ] If recovery is needed, a `--dry-run` restore was reviewed and its backup SHA-256/provenance was recorded before any `--apply` run.

## Deploy and smoke test

- [ ] Deploy only from the approved `main` commit.
- [ ] In Deploy Logs, confirm, in order, the server boot line, webhook deletion/long-polling start, and the bot username started line.
- [ ] Open `https://<domain>/healthz` for process liveness, then `https://<domain>/readyz` and confirm `web: true`, `bot.enabled: true`, `bot.started: true`, `bot.polling: true`, and `bot.dbAvailable: true` when persistence is expected.
- [ ] Send `/status` from an admin and confirm the bot, polling, database, and profile counts.
- [ ] Send `/start` as a non-admin and open the Mini App.
- [ ] Submit a test inquiry and confirm it is stored and delivered to admins. Close the test lead afterwards.
- [ ] If the release touches import, forward a fixture post and verify preview, edit, publish/update, and photo behavior.
- [ ] If the release touches paid access, use the payment/manual-order support procedure with a controlled test account.
- [ ] Confirm `/premium`, `/paysupport`, `/terms`, and `/refund` are available to the intended roles.

## After deploy

- [ ] Check Railway logs for errors, repeated restarts, failed notifications, `409`, database errors, and upload errors.
- [ ] Check the first scheduled backup cycle or the most recent `backup_log` entry when backups are enabled.
- [ ] Record the deployed commit, deploy time, smoke-test result, and any follow-up issue.
- [ ] If a smoke test fails or data integrity is uncertain, stop operational changes and follow [`railway-rollback.md`](railway-rollback.md).

## Explicit product gaps

Shipped since this list was first written: the similarity-based possible-duplicate queue (admin → Доверие), the admin health panel (admin → Здоровье: database, bot, queues, notifications, background jobs) and the import preview/state queue (admin → Импорт). Still not implemented: an import dry-run with export rollback for a whole batch, and one combined payment/availability/inbox control plane. Do not mark those two complete based on the current admin UI. The current release blockers are tracked in [`release-readiness-audit.md`](release-readiness-audit.md).
