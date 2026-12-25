#!/bin/bash
# RECORDS-CHECK. Called by scripts/merge.ts, or by hand.
# Verifies that the .factory/state/*.jsonl records of a PR head are honest
# against origin/main: (a) every line parses as JSON; (b) the origin/main file's
# lines are an exact prefix of the head file OR, if main moved after the branch,
# every main line appears in head in order and the case is reported;
# (c) no duplicate line in head; (d) counts main/head/added are printed.
# In the
# relaxed/union case, the branch side must also keep its own lines - every line
# of the file at merge-base(origin/main, head) and every line added on the
# branch (first-parent side, most recent merge's head^1) must still be in head;
# the report carries "branch lines lost: n" (PROBLEM if > 0).
# Exit 0 = OK, 1 = problem, 2 = usage error.
# Read-only: fetches in the read clone (FACTORY_READ_CLONE, a clone of the repository used for reading only),
# never commits, pushes, or writes inside any repository.
#
# Usage:
#   check-records.sh <pr-number>                                    check a PR (report on stdout)
#   check-records.sh --compare <main-file> <head-file> [base-file] [branch-file]
#                                                                    compare files (self-test); base/branch
#                                                                    optional, enable the branch-side check
set -uo pipefail

CLONE=${FACTORY_READ_CLONE:-}
REPO=tipyaf/factory

COMPARE_JS=$(cat <<'JSEOF'
const fs = require("fs");
const mf = process.env.MF, hf = process.env.HF;
const expect = process.env.EXPECT || "auto";
const label = process.env.LABEL || "";
const baseF = process.env.BASE_F || "";
const branchF = process.env.BRANCH_F || "";
function read(f) {
  if (!f) return null;
  if (!fs.existsSync(f)) return null;
  const t = fs.readFileSync(f, "utf8");
  const lines = t.split("\n");
  while (lines.length && lines[lines.length - 1] === "") lines.pop();
  return lines.filter(l => l.trim() !== "");
}
function dups(L) {
  const seen = new Set(), d = [];
  for (const l of L) { if (seen.has(l)) d.push(l.slice(0, 60)); else seen.add(l); }
  return d;
}
// ordered greedy subsequence: how many of sub's lines are found, in order, in sup
function subseqCount(sub, sup) {
  let j = 0;
  for (let i = 0; i < sup.length && j < sub.length; i++) { if (sup[i] === sub[j]) j++; }
  return j;
}
const problems = [];
const notes = [];
const M = read(mf), H = read(hf), B = read(baseF), BR = read(branchF);
let cCase = "n/a", mm = 0, hh = 0, added = 0;
[["main", M], ["head", H], ["base", B], ["branch", BR]].forEach(pair => {
  const side = pair[0], L = pair[1];
  if (L === null) return;
  L.forEach((l, i) => {
    try { JSON.parse(l); } catch (e) { problems.push("INVALID JSON " + side + " line " + (i + 1) + ": " + l.slice(0, 80)); }
  });
});
if (M !== null && H === null) {
  problems.push("state file removed on head (exists on origin/main)");
} else if (M === null && H !== null) {
  cCase = "new-file"; hh = H.length; added = H.length;
  const d = dups(H);
  if (d.length) problems.push("duplicate lines in head new file: " + d.length + " (first: " + d[0] + ")");
} else if (M !== null && H !== null) {
  mm = M.length; hh = H.length;
  const d = dups(H);
  if (d.length) problems.push("duplicate lines in head: " + d.length + " (first: " + d[0] + ")");
  const md = dups(M);
  if (md.length) notes.push("NOTE: origin/main file already contains " + md.length + " duplicated line(s)");
  let isPrefix = H.length >= M.length;
  if (isPrefix) { for (let i = 0; i < M.length; i++) { if (H[i] !== M[i]) { isPrefix = false; break; } } }
  const matchedMain = subseqCount(M, H);
  if (isPrefix) {
    cCase = "prefix-exact"; added = H.length - M.length;
  } else if (M.length > 0 && matchedMain === M.length) {
    cCase = "union-relaxed"; added = H.length - matchedMain;
    if (expect === "strict") problems.push("not an exact prefix although origin/main has NOT advanced since the branch point (expected prefix-exact)");
  } else {
    cCase = "missing-main-lines"; added = matchedMain;
    problems.push("only " + matchedMain + "/" + M.length + " origin/main lines found in head (in order); " + (M.length - matchedMain) + " missing" + (expect === "relaxed" ? " (main HAS advanced; union merge expected)" : ""));
  }
  // Branch-side check (second half of rule b): runs when base/branch files were provided
  // (PR mode provides them in the relaxed case only).
  if (B !== null || BR !== null) {
    const baseLines = B === null ? [] : B;
    const lostBase = baseLines.length - subseqCount(baseLines, H);
    let branchOwn = [];
    let branchLost = 0;
    if (BR !== null) {
      // branch's own lines = branch lines not accounted for by base (content, order kept)
      const baseCount = new Map();
      baseLines.forEach(l => baseCount.set(l, (baseCount.get(l) || 0) + 1));
      for (const l of BR) {
        const c = baseCount.get(l) || 0;
        if (c > 0) baseCount.set(l, c - 1); else branchOwn.push(l);
      }
      branchLost = branchOwn.length - subseqCount(branchOwn, H);
    }
    const lost = lostBase + branchLost;
    notes.push("branch check: base lines=" + baseLines.length +
      ", branch-own lines=" + (BR === null ? "n/a (first-parent side unavailable)" : branchOwn.length) +
      ", branch lines lost: " + lost);
    if (lost > 0) problems.push("branch lines lost: " + lost + " (base lines missing from head: " + lostBase + "; branch-own lines missing: " + branchLost + ")");
  }
}
const status = problems.length ? "PROBLEM" : "OK";
console.log(label + ": " + status + " case=" + cCase + " main=" + mm + " head=" + hh + " added=" + added +
  (problems.length ? " | " + problems.join(" | ") : "") +
  (notes.length ? " | " + notes.join(" | ") : ""));
process.exit(problems.length ? 1 : 0);
JSEOF
)

run_compare() { # $1=label $2=mainfile $3=headfile $4=expect $5=basefile(optional) $6=branchfile(optional)
  LABEL="$1" MF="$2" HF="$3" EXPECT="${4:-auto}" BASE_F="${5:-}" BRANCH_F="${6:-}" node -e "$COMPARE_JS"
}

usage() {
  echo "usage: check-records.sh <pr-number>"
  echo "       check-records.sh --compare <main-file> <head-file> [base-file] [branch-file]"
  exit 2
}

[ $# -ge 1 ] || usage

if [ "$1" = "--compare" ]; then
  case $# in 3|5) ;; *) usage ;; esac
  run_compare "$(basename "$2") -> $(basename "$3")" "$2" "$3" auto "${4:-}" "${5:-}"
  exit $?
fi

[ $# -eq 1 ] || usage
PRN="$1"
case "$PRN" in
  *[!0-9]*) echo "ERROR: PR number must be digits"; exit 2 ;;
esac

[ -n "$CLONE" ] || { echo "ERROR: FACTORY_READ_CLONE is not set"; exit 2; }
cd "$CLONE" || { echo "ERROR: read clone $CLONE missing"; exit 1; }
git fetch origin -q || { echo "ERROR: git fetch origin failed"; exit 1; }
git fetch origin "pull/$PRN/head" -q || { echo "ERROR: git fetch origin pull/$PRN/head failed"; exit 1; }
HEAD_SHA=$(git rev-parse FETCH_HEAD) || { echo "ERROR: cannot resolve FETCH_HEAD"; exit 1; }
GH_SHA=$(gh pr view "$PRN" --repo "$REPO" --json headRefOid -q .headRefOid 2>/dev/null) || GH_SHA="(gh lookup failed)"
if [ "$HEAD_SHA" != "$GH_SHA" ] && [ "$GH_SHA" != "(gh lookup failed)" ]; then
  echo "WARN: fetched head $HEAD_SHA != gh headRefOid $GH_SHA"
fi
MAIN_TIP=$(git rev-parse origin/main)
BASE=$(git merge-base origin/main "$HEAD_SHA")
if [ "$BASE" = "$MAIN_TIP" ]; then EXPECT=strict; else EXPECT=relaxed; fi

echo "RECORDS-CHECK PR #$PRN"
echo "date: $(date -u +%Y-%m-%dT%H:%MZ)"
echo "head: $HEAD_SHA (gh headRefOid: $GH_SHA)"
echo "origin/main: $MAIN_TIP"
echo "merge-base: $BASE"
echo "expectation: $EXPECT (strict = main has not advanced since the branch point, exact prefix required; relaxed = main moved, union merge allowed + branch-side lines check)"

# A plain mktemp ignores TMPDIR on macOS, and the command sandbox lets a command write in TMPDIR only.
TD=$(mktemp -d "${TMPDIR:-/tmp}/check-records.XXXXXX") || { echo "ERROR: no temporary folder"; exit 1; }
trap 'rm -rf "$TD"' EXIT

FILES=$(git diff --name-only origin/main "$HEAD_SHA" -- .factory/state | grep '\.jsonl$' || true)
if [ -z "$FILES" ]; then
  echo "No .factory/state/*.jsonl file differs from origin/main."
  exit 0
fi

FAIL=0
N=0
while IFS= read -r f; do
  N=$((N + 1))
  mf="$TD/main.jsonl"
  hf="$TD/head.jsonl"
  if git cat-file -e "origin/main:$f" 2>/dev/null; then git show "origin/main:$f" > "$mf"; else rm -f "$mf"; fi
  if git cat-file -e "$HEAD_SHA:$f" 2>/dev/null; then git show "$HEAD_SHA:$f" > "$hf"; else rm -f "$hf"; fi
  BASE_F=""
  BRANCH_F=""
  if [ "$EXPECT" = "relaxed" ]; then
    # base version of the file at the merge-base
    BASE_F="$TD/base.jsonl"
    if git cat-file -e "$BASE:$f" 2>/dev/null; then git show "$BASE:$f" > "$BASE_F"; else : > "$BASE_F"; fi
    # branch side: most recent merge on the first-parent chain, its first parent (head^1 = branch side)
    M=$(git rev-list --first-parent --merges "$HEAD_SHA" 2>/dev/null | head -1 || true)
    if [ -n "$M" ]; then
      P=$(git rev-parse "$M^1" 2>/dev/null || true)
      BRANCH_F="$TD/branch.jsonl"
      if [ -n "$P" ] && git cat-file -e "$P:$f" 2>/dev/null; then git show "$P:$f" > "$BRANCH_F"; else : > "$BRANCH_F"; fi
    fi # else: first-parent side unavailable; comparator notes it
  fi
  run_compare "$f" "$mf" "$hf" "$EXPECT" "$BASE_F" "$BRANCH_F" || FAIL=1
done <<< "$FILES"

echo "----"
if [ "$FAIL" -eq 0 ]; then VERDICT=OK; else VERDICT=PROBLEM; fi
echo "SUMMARY PR #$PRN ${HEAD_SHA:0:7}: $VERDICT ($N state file(s) checked against origin/main ${MAIN_TIP:0:7})"
exit "$FAIL"
