#!/bin/bash
# Run the CI steps of the factory repo in the box and time each one (compare with the hosted macOS job).
# Usage (in the box, as dev): box/tests/ci-timing.sh [repo-folder]   Output: one line per step + logs in /tmp/box-ci/.
set -u
repo="${1:-$HOME/factory}"; out=/tmp/box-ci; mkdir -p "$out"; cd "$repo" || exit 1
step() { # name command...
  local name="$1"; shift; local s e rc
  s=$(date +%s); "$@" >"$out/$name.log" 2>&1; rc=$?; e=$(date +%s)
  printf '%-14s rc=%s %4ss\n' "$name" "$rc" $((e - s))
}
step install pnpm install --frozen-lockfile
step lint pnpm lint
step typecheck pnpm typecheck
step check-tests node scripts/check-tests.ts
step unit pnpm exec vitest run
step integration pnpm exec vitest run -c vitest.integration.config.ts
step mutation-dry pnpm mutation --dry-run
