# Release gate

The release gate is intentionally outside product code. It checks the built
Railway artifact at the HTTP boundary and exercises the existing parser through
fixtures without changing parser behavior.

## Local checks

```sh
bun install --frozen-lockfile
bun run typecheck
bun run lint
bun run test
bun run build

# With the built server running on port 4173:
bun run qa:smoke http://localhost:4173
bun run qa:parser-fixtures
```

The database test project needs `TEST_DATABASE_URL` pointing to a disposable
Postgres database. The CI workflow provides Postgres 16 and runs the complete
unit/database suite before the build gate.

## Visual/layout harness

CI installs Playwright Chromium and runs `scripts/screenshots.mjs` against the
built server. The matrix covers 360, 390, 412, 768, 1024 and 1440 CSS pixels in LTR,
then repeats every viewport in RTL. Each route must return successfully, have
non-empty title/body content, and fit horizontally inside its viewport. Page
exceptions and browser console errors fail the job; screenshots are retained as
the preview artifact.

```sh
# From a temporary directory with playwright installed:
node scripts/screenshots.mjs http://localhost:4173 ./shots --assert --rtl
```

The checked routes are the public landing, catalogue, city, service, about,
FAQ and contact pages plus the admin boundary. The harness is a release signal,
not a pixel-baseline test: visual regressions should be reviewed from the
uploaded screenshots before release.
