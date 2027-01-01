---
format: 1
id: REQ-049
type: bug
title: Kernel hotfix of the recurring W2 blockers - person host files, a refused predicted support file, the person route of a stop, proof replay, a stale red, the platform marker and equivalent mutants
wave: W2
components: [kernel]
rules: [CODE-002, CODE-004, TST-004, TST-005]
---
## Need
Kernel hotfix request of ADR-0067 for UN-30 (efficiency, user decision 2026-12-20: "orchestration goes in circles and spends an unreasonable volume of tokens"; kernel defects found in W2 are specified and built before any further chain build). Measured on 2026-12-20: the W2 pilot cost 639 USD against 634 USD of kernel builds, the orchestrator 518, unattributed work 313, the REQ-048 specs 66. The approved measures are: a lean orchestrator (fewer turns, no turn on an empty event, children end a turn only on READY, BLOCKED, PARKED, HANDOFF-READY or a question), these kernel defects fixed before the next chain builds (this request), specs with at most 2 red-team rounds and a Sonnet writer, and session titles that name their REQ or lot. This request is the second measure. Each story removes a measured cost of W2 (rulings, restarts, re-runs); the inventory is `req-049-inventory.md` of the specs-049 session, every file and line re-read on `main` `beae4042`.

- **S-1, person files after red.** `story/land.ts:93-94` accepts a person's commit after red only when every file is a host test (`*.test.*`); the integrity check accepts any file of the host folder (`loop/integrity.ts:27-41`). A helper `host/temp-root.ts` broke `COMMIT_ORDER`: REQ-045/S-5 paid 4 rulings, 3 spec amends, 3 relaunches, a rewrite of 19 host files, about 19 minutes and 4.68 USD (coordination log 2026-12-20 01:59Z to 02:18Z).
- **S-2, a predicted support file under the test folder.** `story/green.ts:45-49` drops it, silently; the story fails after a paid red. REQ-045/S-5: 1.62 USD at the stop, a ruling, an amend, a person commit, a relaunch; REQ-032/S-4: 1 ruling (Q-6).
- **S-3, the stop that only a person can clear.** `CORRECT_NOT_LANDED` and `FIX_BUDGET_FULL` do not name `fx story retry --new-review`: REQ-045/S-3 (2 PARKs, 3 rulings, a refused command, 12.85 USD for the whole chain) paid to discover it. REQ-032/S-6 ended by the same route, but its 29.99 USD came from S-4's replay defect and the cost cap.
- **S-4, proof replay.** The replay at `HEAD` with the test folder of the green tree can never pass a proof that reads the macOS list once a review-round test is listed (`loop/review.ts:75-81`): REQ-032/S-6 3 parks, 3 retry rounds, 2 restarts, 5 amends.
- **S-5, a stale red.** `fx story retry --cause spec` keeps the red commit after an amend of the story text: 6 deviations to `fx story restart` (coordination log lines 79, 362, 431, 478, 495, 636).
- **S-6, the platform marker.** The next helper that wraps `withStoryRepo` escapes the guard: REQ-033's NO-GO, 33 tests in 7 files red on Linux CI, about 1 hour, 5 correct commits.
- **S-7, equivalent mutants.** 60 entries keyed by line number went stale twice (REQ-032/S-7, REQ-045): 2 rulings, a restart, a CI round of 17 minutes.

## Scope
- S-1: a commit after the red commit whose changed paths are all inside the host folder of the story's component, helpers and fixtures included, declaration files (`.d.ts`) excluded, no longer breaks the commit order; lint keeps the host folder free of type augmentations (fixtures linted too) and of exports in host tests, and keeps other code from importing it.
- S-2: the specs gate refuses a story whose `predicted_files` names a support file (not `*.test.*`) under the component's `test/` folder, unless the story is test-only.
- S-3: `CORRECT_NOT_LANDED` of a story with a current review and an open defect, and `FIX_BUDGET_FULL` of a criterion that has titles in host tests, name the person route: a person's commit, then `fx story retry --new-review`.
- S-4: the proof replay of a review fix drops from `HEAD`'s macOS list the entries that name a test file the replay tree does not hold.
- S-5: `fx story retry --cause spec` refuses with `RETRY_RED_KEPT`, naming `fx story restart`, when the story body changed since the red commit, unless `--keep-red` says the red still proves the story.
- S-6: the platform guard finds every `test/support` function that calls `withStoryRepo(`, directly or through another wrapper, and requires the list for each test that calls one.
- S-7: an equivalent mutant is keyed by file, mutator, replacement and the text of its line, with its rank among the lines that have the same text when there are several, and never by a line number (amended 2027-01-01); the 60 entries are migrated.

## Out of scope
- Everything in "Known, out of scope" below: each item has a reason and goes to W3, to lot 2.16 or 2.17, or stays a note.
- The orchestrator's own measures (lean turns, session titles, specs rounds): playbook and process, not kernel code.
- Any change of `fx gate override`, `fx story restart` or the sandbox profiles.

## Stories
- S-1 — A person's file under the host folder, helpers included, does not break the commit order
- S-2 — The specs gate refuses a predicted support file under the component test folder
- S-3 — A stop that only a person can clear names the person route
- S-4 — A proof replay drops the macOS list entries of tests the replay tree does not hold
- S-5 — A spec retry refuses to keep a red commit written for an older story text
- S-6 — The macOS marker follows a test helper that calls withStoryRepo
- S-7 — An equivalent mutant is keyed by the text of its line, not by its line number

## Notes
**Count and order.** Seven stories (ADR-0056: three to eight), one behaviour each, no dependency among them: the inventory's `S-5 depends on S-3` (a shared `story/retry.ts`) disappeared when S-3 became messages only. Predicted files overlap on `scripts/macos-integration-tests.txt` (S-1, S-3, S-4, S-5, S-6, each adding at most one line in sorted order) and `story/retry.ts` is S-5's alone; the scheduler runs them one at a time (`scheduler.max_parallel: 1`).

**Where a sketch of the inventory changed** (each root cause was read in the code; the stories say why).
- S-2: refuses a non-test file under `<component>/test/`, not every path: 28 landed story files and the five stories of REQ-048 list `*.test.*` files there, which the test author writes and the scheduler's footprint uses (`story/footprint.ts:55`); and it lives in the specs gate, not in `fx spec check`, which has no component path and would fail on landed stories.
- S-3: no new `fx story correct` path. `retry --new-review` already withdraws the review and its proofs (`story/retry.ts:39-41`); the cost came from refusals that do not name it.
- S-4: the replay keeps `scripts/` from `HEAD` and filters one file, the macOS list, instead of taking `scripts/` from the green tree: a review fix may change a script, and a green copy would hide it.
- S-5: option (b), re-running red, is a second red commit, which `COMMIT_ORDER` refuses (`story/land.ts:96`); option (a) alone would block the two cases where a spec retry after an amend is right (REQ-032/S-4, REQ-045/S-3), so it asks and `--keep-red` answers. The baseline is a story fingerprint recorded in the `red` step, not the story file at the red commit: the story branch is cut at `start` and `fx spec amend` writes to the integration ref only, so the file at the red commit is older than the text the test author read.
- S-6: a call-name check instead of an import graph: 161 test files import `story-repo.ts`, almost all for constants.
- S-7: the key is the text of the line where the mutant starts, not the exact node text: the 60 entries cannot be migrated to exact slices without a Stryker run. An entry exempts one mutant, and when its text repeats in the file only the one that starts at its `line`: 4 of the 60 entries have a text that repeats in their file.

**Threat model** (brief-template §5; every story that relaxes an integrity or ordering rule; the story Notes hold the detail).
- *S-1 relaxes `COMMIT_ORDER` (ADR-0011 rule 4).* It guards against an agent weakening, deleting or adding a test after red. Only a person or a build session working for them can commit under the host folder: every agent run and every command the kernel runs has the folder read-only and protected (`engine/claude-code-run.ts:235-239`, `loop/sandboxed.ts:249-250`); the kernel commits agent work under its own subjects, none of which the exemption admits. It does NOT cover what a helper does when a host test runs it (CI and the macOS job run it; the lot's pull request shows it), what a helper exports, a syntax form the tripwire list misses (HYPOTHESIS, a build check), a dynamic import of a host path (`import()`, `vi.mock`, `require`), or a bare import of a package whose declaration files augment globals. A declaration file is not exempt: a `.d.ts` without `export` is a global script that changes the type check of `src/` (checked 2026-12-20), so the commit order still refuses it, and a `/// <reference lib|types|path>` in a helper does the same, so lint refuses it in the folder. Other layers: lint refuses `declare global`, `declare module` and namespaces in every file of the folder, fixtures included (the global `fixtures` ignore is lifted for it), and `export` in host tests; it refuses imports of the folder from `src/` and from other tests; `compareHostTests` refuses uncommitted changes, additions and deletions.
- *S-4 relaxes the proof replay (REQ-039/040).* It guards against a fix that passes a proof by changing tests. The filter only removes lines of one list file that name files the replay tree lacks; it adds no test, source or script. It does NOT see a proof that checks the list for a stale entry of a deleted green test (the filter drops it). Other layer: CI runs the platform guard on the merged tree.
- *S-7 relaxes the match of an equivalent-mutant entry.* The file exempts mutants from a non-blocking score. An entry now matches the text of a line, the mutator and the replacement, and exempts one mutant: the one on the line of its `rank` when the text repeats in the file (none without `rank` and `twins`: `EQUIVALENT_AMBIGUOUS`; another number of lines with this text, or no such mutant: stale). A stale entry is still reported, and AC-5's test fails when an entry's text is no line of its file.
- *S-5 and S-2 tighten* (a refusal at the specs gate, a refusal of a retry); S-3 and S-6 change messages and a guard's input only.

**Overlap** (ADR-0067 rule 7), checked on 2026-12-20: PR #170 (REQ-048, `claude/req-048-specs`, merge base diff) changes `.factory/plan.yaml` (lot 2.16 `requests`, `estimate`, `limit`), `docs/bootstrap/03-waves.md` (the generated 2.16 row), `ADR-0071` and its own request files, nothing under `packages/` or `scripts/` or `eslint.config.js`. This request changes `plan.yaml` (a new entry `hotfix-REQ-049`; lot 2.16 untouched) and `03-waves.md` (the generated hotfix row, the "Order from 2026-12-18" paragraph and, for UN-30, `04-user-needs.md`): different lines, so the two merge in either order; run `fx plan check` after the second merge. No other open pull request touches the predicted files (`gh pr list`: #169 is a dependency bump). REQ-045 and REQ-033 are merged in `main` `beae4042`.

**Order** (user, 2026-12-20): REQ-049 is built before lot 2.16 (REQ-048), the kernel fixes first. The build does not need lot 2.16: no story reads `box/`.

**Platform.** macOS and Linux. Tests that run `fx` or `withStoryRepo` are macOS-only and go in `scripts/macos-integration-tests.txt` (S-1 AC-4, S-3 AC-3 and AC-4, S-4 AC-2, S-5 AC-3); the others run on both.

**Size.** Seven stories at about 2.4 USD of build each: 16.8 USD, plus seven specs gates at about 0.28 USD: 2.0 USD (`estimate` in `plan.yaml`). Cap: the story cap is 5 USD and the request cap 40 USD (`.factory/project.yaml`).

**Fail before the code.** Each AC fails on `origin/main` (`beae4042`); each story's Notes say how.

**Known, out of scope (FIX-CANDIDATE).**
- Withdrawing a single review proof of an unlanded story: `retry --new-review` withdraws the whole review, so one wrong proof costs a whole new review (2 to 4 USD); a command that drops one proof needs its own integrity rule (S-3 Notes): W3.
- `landStep` ignores `overrides.jsonl` (an override is whole-stage; the orchestrator rejected the override route; S-1 removes its only trigger): W3.
- The disabled-test check misses a conditional array and `if (...) { it(...) }` (verify-pr-171 LOW-1, coordination log 2026-12-19 09:34Z; `check/test-rules.ts:106-117` matches a regex per line): a real hole that blocks no build; W3.
- Nested `fx` inside bwrap refuses its toolchain check (`story/sandbox.ts:469`, `:500`, `:517`): the loop runs in the box only with lot 2.17's bwrap; check at the lot 2.16 build whether `fx box ci` hits it; lot 2.17.
- `pnpm test:linux` on a Mac cannot catch failures gated by bwrap: lot 2.16 (`fx box ci`).
- The macOS `fx check` sandbox blocks the setuid `/bin/ps`: do not widen the profile; REQ-033 worked around it with an injected runner; W3 (document it in the test rules).
- verify-pr-172 L-1 to L-7 and verify-pr-171 LOW-2: wording and small gaps of tests and specs; W3.
- A green start discards uncommitted inputs outside the sandbox (`loop/discard.ts:11-16`; it now writes a `discard` step with the paths): W3.
- `runChecks` computes the changed files before the intent-to-add refresh (`loop/green.ts:42` against `:52`): one occurrence, symptom unverified; W3.
- The `npx` check is a heuristic (`scripts/npx-check.ts:112-135`): exotic, no occurrence in W2; W3.
- `fx plan check` does not scan requests that have no plan lot (`check/exit-check.ts:117` catches it at `fx status check` only): W3.
- The specs gate does not list the existing tests that pin a changed prompt text (REQ-046/S-3 chain, about 2.5 USD): W3.
- Home paths in recorded messages (`loop/util.ts:12`): W3.
- `check-toolchain-pins.ts` throws on an unreadable `box/versions.env` (`scripts/check-toolchain-pins.ts:31`): W3.
- An alias import of a platform wrapper (`import { withRunRepo as run }`) escapes S-6's call-name check; a person adds the alias to the list: W3.
