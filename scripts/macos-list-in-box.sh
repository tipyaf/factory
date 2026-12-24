#!/bin/bash
# Which files of scripts/macos-integration-tests.txt pass in the factory box? Runs them one by one, one line per file.
# A measurement, run by hand: no check calls it.
# Usage (in the box, as dev, dependencies installed): bash scripts/macos-list-in-box.sh <repo-folder>
# Line: `pass|FAIL|NONE <seconds>s <file> | <test counts of vitest>`, the logs in /tmp/box-macos-list/.
# NONE: vitest ran no test. A pass with skipped tests proves only what ran, so read the counts.
# The repository must be outside HOME, /tmp, /var/tmp and /run: the command sandbox hides them, and a test whose fixture runs
# this checkout's kernel then fails there for that reason alone. Give such a folder as the argument.
set -u
[ $# -eq 1 ] || { echo "usage: bash scripts/macos-list-in-box.sh <repo-folder>" >&2; exit 2; }
repo="$1"
out=/tmp/box-macos-list
limit="${FILE_TIMEOUT:-900}"
[ "$(uname -s)" = Linux ] || { echo "this runs in the box, not on $(uname -s)" >&2; exit 2; }
cd "$repo" || exit 2
list=scripts/macos-integration-tests.txt
[ -r "$list" ] || { echo "no $list in $repo" >&2; exit 2; }
mkdir -p "$out"
passed=0
failed=0
while IFS= read -r file; do
  log="$out/${file//\//_}.log"
  start=$(date +%s)
  NO_COLOR=1 timeout "$limit" pnpm exec vitest run -c vitest.integration.config.ts "$file" </dev/null >"$log" 2>&1
  code=$?
  tests="$(sed -n 's/^ *Tests  *//p' "$log" | tail -1)"
  if [ "$code" -ne 0 ]; then
    result=FAIL
    tests="${tests:-exit $code, see $log}"
  elif [ -z "$tests" ]; then
    result=NONE
    tests="see $log"
  else
    result=pass
  fi
  if [ "$result" = pass ]; then passed=$((passed + 1)); else failed=$((failed + 1)); fi
  printf '%s %4ss %s | %s\n' "$result" $(($(date +%s) - start)) "$file" "$tests"
done < <(grep -vE '^[[:space:]]*(#|$)' "$list")
echo "$passed passed, $failed not passed"
[ "$failed" -eq 0 ]
