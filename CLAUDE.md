# Trump Curves (velvet-house-concierge)

Every push to `main` deploys to Railway (one replica, `scripts/cluster.mjs`, health at `/readyz`), so work goes on
a branch and into a PR to `main`; the owner merges.

You're done when `bash scripts/check.sh` passes and you've followed `.claude/skills/verify/SKILL.md`. Put both
outputs in the PR. CI (`ci.yml`) also builds the SSR bundle, runs the HTTP smoke test and the screenshot matrix;
`docs/release-gate.md` explains each check. If you couldn't run something, say it's unverified.

Every profile needs a recorded 18+ and consent check before it can be shown; tests record one automatically
(`src/test-utils/auto-verify.ts`). Don't loosen that gate, because it's what keeps minors and people who didn't
agree off the site.

Client contacts are encrypted in the database with `DATA_KEY` (`docs/data-privacy.md`); new fields with personal
data go through the same path.

Texts exist in three languages (`src/lib/locales/ru.ts` is the source, plus `en.ts` and `ar.ts`, which is RTL), so
a new string goes into all three.

`.env` and `.data/` (local uploads) hold real tokens and people's photos; `.env.example` has the names.
