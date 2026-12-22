---
format: 1
id: REQ-055
type: bug
title: Kernel hotfix - a red run without a result is refused, and an amend with specs problems starts no agent
wave: W2
components: [kernel]
rules: [CODE-002, CODE-004, TST-004, TST-005]
---
## Need
Two kernel defects found untracked by the W2 close-out audit of 2026-12-22 (N-1 and D-28, both MEDIUM), read again in the code of `main` `a493f1cb`. This request is also the demonstration request of the W2 close-out: every stage runs through `fx`.

N-1: `checkRed` (`packages/kernel/src/story/red.ts`) raises "no story test fails" only when `check.results.length > 0`. A test command that ends without a readable report (the runner crashes, or its report file is not written) gives an empty list of results, and the red step accepts it: a red commit is made although no test was seen failing.

D-28: `amendSpec` (`packages/kernel/src/loop/amend.ts`) collects the problems of `checkProjectSpecs`, then runs its gate loop anyway. Each gate that passes its script layers starts a paid verifier run, and `amendAccepted` (`packages/kernel/src/story/amend.ts`) then refuses the amendment because of the specs problems that were known before the first run.

## Scope
- The red step is refused with a stable problem code when the story has test files to run and the run gives no result for any of them, for a story of either kind (`code` or `tests`). Nothing is committed. A command refused by the sandbox (exit 126) keeps the `TEST_RUN_REFUSED` problem of REQ-054.
- `fx spec amend` stops on the problems of `checkProjectSpecs` before any gate of the amendment runs: no agent starts, no gate record is appended, nothing is committed, and the specs problems are reported with exit code 1.

## Out of scope
- A run that gives a result for some of the story's test files and none for another: the runners split the files by kind and by platform, so a missing file is not always an error.
- The fix round (`packages/kernel/src/loop/fix.ts`), the green step and the acceptance fix: their own reading of an empty run is a candidate for W3.
- The order of the gates, the verifier's prompt and the reuse of verdicts: unchanged.
- An amendment without specs problems: what it records, commits and reports is unchanged.

## Stories
- S-1 — The red step refuses a test run that gives no result
- S-2 — An amendment with specs problems stops before any gate

## Notes
**The two needs are independent**: they share no source file, so each one fits one story and neither depends on the other.

**Known test of today's behaviour**: `packages/kernel/test/unit/story/red.test.ts` calls `checkRed` with `results: []` and expects no problem. The caller that asks only for the budget (`packages/kernel/src/loop/fix.ts`, `RED_OVER_BUDGET`) also passes an empty list on purpose, so `checkRed` must be told that test files were run; an empty list alone is not an error.

**A gate without its verifier is not an answer to D-28**: a passing record made without a verdict would count as a valid gate.
