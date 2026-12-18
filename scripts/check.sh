#!/usr/bin/env bash
# Every fast check in one command. Used by the Stop hook (.claude/hooks/on-stop.sh), by CI and by people.
# Prints a short list of failures, exits 1 if anything failed.
#
# Runs the release-contract tests, typecheck, eslint (correctness rules, as CI), unit tests, the static
# accessibility gate, and the Postgres tests when TEST_DATABASE_URL is set. About 1.5 minutes.
# The SSR build, the HTTP smoke test and the screenshot matrix stay in CI (ci.yml).
DEFAULT_BASE=origin/main
set -u
cd "$(dirname "$0")/.." || exit 1

failed=()
log=$(mktemp)
trap 'rm -f "$log"' EXIT

step() {  # step "name" cmd args...
  local name=$1; shift
  local t=$SECONDS
  if "$@" >"$log" 2>&1; then
    echo "PASS  $name ($((SECONDS - t))s)"
  else
    echo "FAIL  $name ($((SECONDS - t))s)"
    tail -n 30 "$log" | sed 's/^/      /'
    failed+=("$name")
  fi
}

# Files this branch changed: vs the base branch, plus uncommitted and new files. Empty without git.
changed_files() {
  command -v git >/dev/null 2>&1 || return 0
  local base=${CHECK_BASE:-$DEFAULT_BASE}
  { git diff --name-only "$base"...HEAD 2>/dev/null || git diff --name-only "$base" HEAD 2>/dev/null
    git diff --name-only HEAD 2>/dev/null; git ls-files --others --exclude-standard 2>/dev/null; } | sort -u
}

finish() {
  if [ ${#failed[@]} -gt 0 ]; then
    echo "CHECK FAILED: ${failed[*]}"
    exit 1
  fi
  echo "CHECK PASSED"
}

if ! command -v bun >/dev/null 2>&1; then
  echo "FAIL  bun is not installed (https://bun.sh)"
  exit 1
fi
if [ ! -d node_modules ]; then
  echo "....  bun install --frozen-lockfile"
  if ! bun install --frozen-lockfile >"$log" 2>&1; then
    tail -n 15 "$log"
    echo "FAIL  dependencies could not be installed (is the registry reachable?)"
    exit 1
  fi
fi

release_contract() {
  node --test scripts/verify-release-config.test.mjs scripts/release-workflow.test.mjs scripts/cluster.test.mjs &&
    node scripts/verify-release-config.mjs
}
step "Railway release contract" release_contract
step "no root index.html (Railway serves the SSR build)" test ! -e index.html
step "typecheck" bun run typecheck
step "eslint (correctness rules, as CI)" bunx eslint . --rule 'prettier/prettier: off'
step "unit tests (vitest)" bun run test -- --project=unit
step "static accessibility gate" node qa/accessibility-static.mjs
if [ -n "${TEST_DATABASE_URL:-}" ]; then
  step "database tests (vitest, Postgres)" bun run test -- --project=db
else
  echo "SKIP  database tests: set TEST_DATABASE_URL to a scratch Postgres (CI runs them)"
fi

finish
