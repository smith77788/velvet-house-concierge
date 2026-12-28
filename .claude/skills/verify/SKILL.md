---
name: verify
description: Check a Trump Curves change by really running the app from a fresh clone, headless, against a scratch Postgres with test data. Use after every change, before saying it's done or opening a PR.
---
# Verify a change by running it

## 1. Set up (fresh clone, Ubuntu)
```bash
bun install --frozen-lockfile
service postgresql start                                  # or any scratch Postgres 16
createdb -U postgres vhc_test
export TEST_DATABASE_URL=postgres://postgres:pg@localhost:5432/vhc_test
bash scripts/check.sh
```
If the registry is unreachable, stop here and report the change as unverified. Never point anything at the
production database.

## 2. Exercise the part you changed
- **Screens:** `NODE_OPTIONS=--max-old-space-size=3072 bun run build`, then
  `DATABASE_URL=$TEST_DATABASE_URL PORT=4173 node dist/server/index.mjs`, seed with `scripts/seed-visual-smoke.sql`
  and run `node scripts/screenshots.mjs http://localhost:4173 ./shots --assert --rtl --profile-id=<id>` (as the
  CI visual matrix does). Look at the screenshots of the screen you changed in ru, en and ar.
- **Server routes and the bot:** with the server above, `node scripts/smoke.mjs http://localhost:4173`, then call
  the route you changed with `curl`.
- **Database code:** add or run the `*.db.test.ts` file for it (`bun run test -- --project=db`).

Also try one thing that should be refused (a profile without the 18+/consent record, a non-admin on an admin route,
a repeated inquiry) and show the refusal.

## 3. Report
Put in the PR: the `scripts/check.sh` output, what you ran, what you saw (screenshots or output), the refusal case,
and anything you couldn't check.
