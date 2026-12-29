#!/usr/bin/env bash
# What a part of CI runs for a change (REQ-067; docs/kernel/code-quality.md "Which checks a change needs").
# The kernel and the table that decide are those of the base commit, never of the change. In doubt, everything runs.
# Only a pull request onto main runs less. Says the kind, why and what did not run in the summary of the run.
# Writes `code`, `unit` and `integration` to $GITHUB_OUTPUT; the test files of a tested document go to
# $RUNNER_TEMP/scope-unit.txt and $RUNNER_TEMP/scope-integration.txt.
set -uo pipefail

unit_list="$RUNNER_TEMP/scope-unit.txt"
integration_list="$RUNNER_TEMP/scope-integration.txt"
base_tree="$RUNNER_TEMP/scope-base"
: >"$unit_list"
: >"$integration_list"

output() {
  printf 'code=%s\nunit=%s\nintegration=%s\n' "$1" "$2" "$3" >>"$GITHUB_OUTPUT"
}

# For a person only: it changes no answer, and a summary that cannot be written changes nothing. The reason may hold names of
# the change, which are the author's: plain characters only, in a code block, where GitHub reads no markdown.
summary() {
  local LC_ALL=C plain='[^A-Za-z0-9 ._:,/`-]' why
  why=${2//$plain/?}
  [[ -n "${GITHUB_STEP_SUMMARY-}" ]] || return 0
  # shellcheck disable=SC2016 # the backticks are markdown
  { printf 'Kind of the change: `%s`\n\n    %s\n\nNot run: %s\n' "$1" "$why" "$3" >>"$GITHUB_STEP_SUMMARY"; } 2>/dev/null || true
}

everything() {
  echo "kind code: $1"
  echo "every command of this part runs"
  summary code "$1" "nothing, every command of this part runs"
  output true false false
  exit 0
}

[[ "${GITHUB_EVENT_NAME-}" == pull_request ]] || everything "not a pull request"
# Onto another branch, a green check would stay on the head when the base becomes main: a change of base starts no run.
[[ "${GITHUB_BASE_REF-}" == main ]] || everything "the base branch is not main"
# The checkout of a pull request is the test merge of GitHub: its first parent is the commit the change is merged into.
git rev-parse --verify --quiet 'HEAD^2^{commit}' >/dev/null || everything "the checkout is not a merge commit"
base=$(git rev-parse --verify --quiet 'HEAD^1^{commit}') || everything "there is no base commit"

git worktree add --detach --quiet "$base_tree" "$base" || everything "the base commit cannot be checked out"
trap 'git worktree remove --force "$base_tree"' EXIT
(cd "$base_tree" && pnpm install --prod --frozen-lockfile --ignore-scripts --filter @factory/kernel) ||
  everything "the kernel of the base cannot be installed"
answer=$(node "$base_tree/packages/kernel/src/cli/main.ts" check scope --base "$base" --head HEAD) ||
  everything "fx check scope of the base gave no answer"

first=${answer%%$'\n'*}
case "$first" in
  "kind document "*)
    echo "$first"
    echo "not run: lint, unused code, types, unit tests, mutation dry run and integration tests, since only documents changed"
    summary document "${first#kind document }" "lint, unused code, types, unit tests, mutation dry run and integration tests"
    output false false false
    exit 0
    ;;
  "kind tested-document "*) ;;
  "kind code "*) everything "${first#kind code }" ;;
  *) everything "fx check scope of the base gave no known kind" ;;
esac

# A test file of a test folder, in characters that need no quoting.
test_file='^(packages/[A-Za-z0-9_.-]+|scripts)/test/(unit|integration)/[A-Za-z0-9_./-]+\.test\.ts$'
while IFS= read -r line; do
  [[ "$line" == "test "* ]] || continue
  file=${line#test }
  [[ "$file" =~ $test_file && -f "$file" ]] || everything "the test $file cannot be run by itself"
  if [[ "${BASH_REMATCH[2]}" == unit ]]; then echo "$file" >>"$unit_list"; else echo "$file" >>"$integration_list"; fi
done <<<"$answer"
[[ -s "$unit_list" || -s "$integration_list" ]] || everything "a tested document comes with no test"

echo "$first"
echo "not run: lint, unused code, types, mutation dry run and every test that reads no changed document"
echo "only these tests run, the unit tests in their part and the others in the integration part 1:"
cat "$unit_list" "$integration_list"
unit=false
integration=false
summary tested-document "${first#kind tested-document }" \
  "lint, unused code, types, mutation dry run and every test that reads no changed document"
[[ -s "$unit_list" ]] && unit=true
[[ -s "$integration_list" ]] && integration=true
output false "$unit" "$integration"
