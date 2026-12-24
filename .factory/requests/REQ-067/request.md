---
format: 1
id: REQ-067
type: improvement
title: Code quality checked by script, and each check only where it is useful
wave: W3
components: [kernel]
rules: [CODE-002, CODE-004, TST-004, TST-005]
---
## Need
Two needs of the user, 2026-12-24 (UN-39 and UN-40, lot 3.16).

**Quality by script.** Nothing but a reviewer finds copied code, unused code, import cycles and functions that are too complex or too long. A reviewer costs tokens and does not see the same things twice.

**A check runs only where it is useful.** Every pull request starts every check. 25 of the last 60 merges into `main` changed documents only, and each waited for the whole suite: 443 to 651 seconds in six hosted runs of 2026-12-24. The rule that tells a document from code exists once, in the merge script of PR #218 (open on 2026-12-24), and it takes a root `CLAUDE.md`, which steers agents, for a document.

Exposed: the owner, who waits and pays for checks that cannot find anything, and whose code grows defects that a script could refuse.

## Scope
- `fx check scope` says, for the files changed since a base commit, which kind of change it is, which checks run, and why the others do not. The table is read from the base commit, never from the change.
- Three kinds. *Document*: no code check. *Document read by a test*: the tests that name it. *Code*: everything; also the kind of every file the table does not name and of every file that steers an agent.
- `fx check accepted` refuses a list of accepted findings that grew since the base commit without a written reason.
- `fx box ci` follows the same table.

Done by hand: in the pull request of the build, Knip, jscpd and two ESLint rules with their settings and lists, four more ESLint rules without a list, and the use of the table in the preflight; in a second pull request, after that merge, the use of the table in hosted CI and the merge script.

## Out of scope
- SonarQube, dependency-cruiser, Fallow, `eslint-plugin-sonarjs`, line coverage (study of 2026-12-24).
- Layers between the folders of the kernel: an architecture decision first.
- Copies between tests (8.1 % of their lines): too noisy to block.
- Lower limits than complexity 25 and 100 lines. Lowering one is a later decision.
- The shorter list of macOS tests: the plan has it beside this lot, by hand, with its own proof.
- The review text (lot 3.15) and any change of `fx request check`.

## Stories
- S-1 — Say with `fx check scope` which checks a change needs, from the table of the base commit
- S-2 — Refuse with `fx check accepted` a list of accepted findings that grew without a reason
- S-3 — Let `fx box ci` run only the checks that the table gives

## Notes
**Design step skipped**: this request changes no screen.

**Items this request cites**: SEC-009 (the secret scan in CI, amended below), SEC-110 (exact versions of the new tools), SEC-111 (`check audit` always runs), SEC-113 (age of the new packages), SEC-114 (zizmor starts on a change of `.github/`).

**Stories in mind** (the planner writes the list, with these three and this numbering; all of component `kernel`): S-1 depends on none, S-2 on S-1, S-3 on S-1. S-2 changes the same command file as S-1 and reads the two commits with its function. A story writes only under `packages/kernel`, so the settings of the tools are work by hand. Forecast, as in the plan: 3 stories, 14 USD, gates 2.

**User decisions**, closed: Knip, jscpd and two ESLint rules, in a small lot beside 3.15; a change of documents only starts no code check. **Rulings of the orchestrator**, 2026-12-24: the kind "document read by a test" starts at least those tests; a root `CLAUDE.md` and every file that steers an agent count as code; the table is read from `main`; Knip runs at request level; S-3 is kept, and is the last story: it changes `packages/kernel/src/loop/box-ci.ts`, the only file of `loop/` that existed before and that this lot touches, and no other session changes it meanwhile; requests, stories and records stay documents, because the spec gates, `fx status check` and the review read them; `check sast` reads the whole code, for the reason in the table below.

**Measured, hosted CI** (Linux x64, six green runs of 2026-12-24), in seconds: lint 33 to 50, types 2 to 3, `pnpm test:linux` 338 to 503, mutation dry run 37 to 57, gate canaries 3 to 5, sandbox install 9 to 13, checkout with Node, pnpm and install 13 to 17. Secret job: 65 to 108. Measured elsewhere: `check sast` 19 to 29 on the Mac and 22 to 53 in the box (REQ-062).

**Measured, tools** (macOS arm64, Node 26.14.0, `main` at `9f83d7d3`): Knip 6.57.0 3.7 s on a loaded Mac, jscpd 5.4.4 0.1 s, the two ESLint rules alone 6.2 s.
- *Install.* 68 lines more in the lockfile, most of them binaries for other platforms; Linux x64 and arm64 are there. No install script. `fx check supply-chain`: 0 problems. The age rule accepts both versions. Licences of the packages installed on the Mac: MIT, ISC, one BSD-3-Clause. Knip brings `jiti`, an optional peer of ESLint, so ESLint could then read a configuration in TypeScript.
- *Knip* with `ignoreExportsUsedInFile`: 1 unused file, 6 exports, 1 type, 1 dependency (`@factory/kernel` in the root manifest) and 5 import cycles, not 135. The first four kinds are corrected by hand, so only the 5 cycles are accepted. Cycles are reported with code 0 unless `rules: { cycles: "error" }` is set. An accepted entry that matches nothing fails only with `--check-suppressions`.
- *ESLint*, source only: 23 functions above complexity 25, 7 above 100 lines, in 24 files. Counted again on `main` at `bd821792`, after PR #217 and #216: the same three numbers. Its list counts per file and rule; an entry too many fails (code 2). So a known function that gets worse passes, and so does a swap inside one file.
- *jscpd*, source only: 102 copies. A new copy fails (`--fail-on-new-clones=0`), also against a git reference (`--baseline-from-ref`). An entry that matches nothing **passes**. One line added inside a known copy gives 3 new ones.

**Five ESLint rules on plain mistakes** (added by the orchestrator, 2026-12-24, from the study of what our review does not look for). No new tool: ESLint 10.17.0 and typescript-eslint 8.76.0 have them, outside the sets we use. Tried with their default options on `main` at `db4685da`, all linted files, tests included. Counted again at `bd821792` (1026 files): the same numbers, on the same lines.

| Rule | Sources | Tests | Real | Decision |
|---|---|---|---|---|
| `@typescript-eslint/switch-exhaustiveness-check` | 2 | 0 | 2, no wrong behaviour today | blocks |
| `array-callback-return` | 0 | 0 | - | blocks |
| `no-unreachable-loop` | 0 | 0 | - | blocks |
| `no-unmodified-loop-condition` | 0 | 0 | - | blocks |
| `no-promise-executor-return` | 2 | 31 | 0 | left out |

- *Time*: about 0.2 s for the four rules together in a lint of 28 s (macOS arm64). The types are already loaded for the rules in place.
- *Each rule was seen to report* on a defect written for it, so the zeros are not a rule that is off. `no-unmodified-loop-condition` says nothing about a condition that reads a property (`i < list.length`): it finds a part of these loops only.
- *The 2 findings* are a `default` that takes known values in silence: `packages/kernel/src/story/schedule.ts:239` (`build`, `acceptance`, `pr`) and `packages/kernel/src/story/toolchain.ts:98` (`undefined`). Corrected by hand by naming these cases before `default`, tried: no finding left, types correct, same behaviour. The option that accepts a `default` as complete gives 0 findings and is not used: a new stage would then pass unseen, which is the defect we look for.
- *Left out*: the 33 findings of `no-promise-executor-return` are all a short executor whose value nobody reads, most of them `new Promise((resolve) => setTimeout(resolve, 20))`. Not one is a defect, and `allowVoid` gives the same 33.
- They block at once, without an accepted list: tests and scripts are covered too, `switch-exhaustiveness-check` on `.ts` files only, because it needs types. `fx check accepted` and the stories do not change.

**GitHub documentation**, read on 2026-12-24 ([required checks](https://docs.github.com/en/pull-requests/collaborating-with-pull-requests/collaborating-on-repositories-with-code-quality-features/troubleshooting-required-status-checks), [workflow syntax](https://docs.github.com/en/actions/reference/workflows-and-actions/workflow-syntax), [conditions](https://docs.github.com/en/actions/how-tos/write-workflows/choose-when-workflows-run/control-jobs-with-conditions)):
- a workflow skipped by a path filter leaves its required check pending: the merge is blocked;
- a job skipped by its own `if` reports success, and so passes a required check;
- a job skipped because a job it needs **failed** may not block the merge either.

**Decisions for the stories**
- *Hosted CI: steps are skipped, never a job or a workflow.* The two required jobs always start and always report a real result. In `suite`, the first step runs `fx check scope`; each code step has a condition that runs it unless the answer is exactly "not needed"; the last step writes the reasons in the summary of the run. When the first step fails, the job fails. This avoids the third point above, says why, and the merge script still finds SUCCESS and not SKIPPED. A document then costs about 20 seconds in place of 7 to 11 minutes (estimate from the steps above). The `secrets` job always runs too; the perimeter of its steps is in the table below.
- *The decision comes from the base commit*: the table **and** the kernel that reads it. So the kernel of `main` must already have the command: hosted CI and the merge script use the table in a pull request that comes **after** the merge of the build. In the build itself `fx check scope` would be a wrong usage there, and the job could never pass. On a pull request the checked-out commit is the merge, and its first parent is `main` (the checkout of `suite` then needs `fetch-depth: 2`, today it has 1); a push on `main` or a run by hand has no base and runs every check (gitleaks on `main`: the new commits, see below).
- *The table*, `.factory/check-scope.yaml`, lists the documents and nothing else decides: no table, a table that cannot be read, an unknown path, a renamed file (old and new path both count), a link, an empty or unreadable list of changes are all code. Files that steer agents are refused in the list of documents by the kernel itself, whatever the table says: `CLAUDE.md`, `AGENTS.md` and `SKILL.md` in any folder, `.claude/`, playbooks, `.factory/rules/`.
- *Documents read by tests are computed*, not listed: a test that holds the name of the document (and the name of its folder, when another file has the same name). When a helper or a fixture of the tests holds it, the change is code. Today 17 of the documents under `docs/` (measured at `bd821792` with this rule), for example `docs/kernel/configuration.md` and `docs/bootstrap/02-spec-format.md`. A table entry may name its tests, and its list then replaces the computed one. It is needed where tests write files of the same name in a temporary folder: 60 test files name `stories/S-1.md` and 53 name `gates.jsonl` (88 and 58 with their helpers and fixtures), for fixtures and not to read ours. So `.factory/requests/` (with `plan-file.test.ts`, which lists that folder), `.factory/state/`, `.factory/plan.yaml` and the root `README.md` name theirs. A test that needs macOS makes the change code.
- *Specs and records* (`.factory/requests`, `.factory/state`) are documents: no code check reads them, and `fx status check`, the spec gates and the review do. `fx status check`, the plan render and the link checks always run.
- *Perimeter*: the smallest one that can hold the fault, see the table below. The table of kinds also says which files start each check.
- *Where each check runs.* jscpd and ESLint in `pnpm lint` (CODE-001: story, request check, preflight, CI, box). Knip as a request check, in the preflight, CI and the box: during a story, an export made for the next one is unused. Knip executes the configuration files of the project, so with agents' code it runs in the sandbox only.
- *The request check does not read the table.* git cannot be read in its sandbox (REQ-062), and a request always changes code. So `packages/kernel/src/loop/request-check.ts` does not change.
- *Accepted findings.* Each tool keeps its own list, so that a run in the sandbox needs no git. `fx check accepted` compares the lists of the change with those of the base commit: a list that `main` does not have yet is a starting point and needs no reason, and a list may be emptied but not removed; then each new entry, or higher count, needs an entry with a reason of 10 characters or more in `.factory/quality/accepted.yaml`, and a reason that matches nothing is refused. It runs where git can be read: preflight and hosted CI. jscpd accepts a stale entry, so its script makes the list again in a temporary folder and compares.
- *Known limits, accepted*: a known complex function may get worse, and a swap passes. The reviewer keeps them. Changing one side of a known copy is refused until the copy is shared or accepted again: wanted, because a fix made on one side only is the defect that copies cause.
- *A project built by the factory* gets both commands with the kernel. Without a table everything is code. The three tools are lines of its stack profile and its own settings: Knip needs its entry points. No template exists today; it belongs to the lot that writes the profiles.

**Perimeter of each check.** Rule of the user, 2026-12-24: every check and script covers only what it needs, so that none lasts longer than useful. A perimeter wider than the changed files needs a reason: its fault can show elsewhere. A new check comes with its line here.

| Check | Starts when | Looks at | Why wider than the changed files |
|---|---|---|---|
| Lint, with the two size rules and the four rules on plain mistakes | a program file or the lint settings changed | the changed files in a story and a request check; all once, before a merge of code | the typed rules: a type changed in one file can make a line of another file wrong. All files too when the settings change |
| Types | a program file, a manifest, the lockfile or a `tsconfig` changed | all | a change of type breaks the files that use it |
| Copied code (jscpd) | a source file or its settings changed | all sources, no test | the other half of a copy is in another file; 0.1 s |
| Unused code, cycles (Knip) | a program file, a manifest or its settings changed | all, at request level only | the export that lost its last user, or the other end of a cycle, is in a file that did not change |
| `check sast` | a program file, its rules, its list or its pin changed | all tracked program files | a rule follows a value from one file to another, and a partial list is refused (REQ-062) |
| Tests | code, or a document read by a test | the impacted ones in a story; those that name the document; all once, before a merge of code | tests start `fx` as a program or read files, and an import graph does not show that |
| macOS tests | code | their list, once, before the merge | same reason |
| Flaky, shellcheck | a test, a shell file changed | the changed files | not wider |
| Mutation dry run, gate canaries | code | all | they prove that the tools start, not that a file is right |
| zizmor | a file of `.github/` changed | `.github/` | not wider |
| `check supply-chain` | always (0.2 s) | the files it reads today (11) | a manifest must agree with the lockfile; it reads names in any folder and any case, which no pattern of the table can say |
| `check audit` | always | the lockfile | a new advisory comes with no change of ours |
| `check secrets` | always | the whole tree | under 2 seconds; an old file can match a new rule |
| `check emails` (REQ-065) | always, on a pull request | the commits that `main` does not have | not wider. In the box it is a part of the check `secrets` |
| `check-toolchain-pins` | a manifest, the lockfile or `box/versions.env` changed; also a part of the tests | these files | the pins must agree with each other |
| gitleaks | always | the new commits, merge commits included; the whole history in the cases of "Secret scan of the history" | not wider, except in those cases |
| Canaries of the secret guard | the guard, its hooks, its rules or its pin changed | the guard | not wider |
| `fx status check`, plan render, links | always | all | a link or a record breaks when its target moves |

"Once, before a merge" is the hosted run of a pull request of code. A push on `main` runs every check, each on its widest perimeter, with two exceptions: gitleaks reads the new commits, and `check emails` does not run, because it judged them on the pull request. This push is the net under a perimeter that was drawn too small. "Program file" is a JavaScript or TypeScript file; a code file that no line names starts every check. Not tried yet: ESLint on some files only with its list of accepted findings (an entry of a file that was not looked at must not count as stale), and a change with no program file, where the list given to ESLint is empty.

**Committed by hand, outside the stories.** In the pull request of the build: `package.json`, `pnpm-lock.yaml`, `eslint.config.js`, `knip.json`, the settings and lists of the tools, `.factory/check-scope.yaml`, `.factory/quality/accepted.yaml`, `.factory/profiles/node-ts.yaml`, `box/checks.yaml`, `scripts/preflight.ts`, `scripts/preflight-check.ts`, `docs/kernel/fx-commands.md`, one canary for each kind of defect in `scripts/gate-canaries.ts`, the correction of the 9 findings of Knip that are not cycles and of the 2 of `switch-exhaustiveness-check`. PR #218 changes `scripts/preflight.ts` and `scripts/preflight-check.ts` too: the build joins it first. In a second pull request, after the merge of the build: `.github/workflows/ci.yml`, after the user's yes only, with the three texts below, and `scripts/merge.ts` (PR #218), whose `isCode` is replaced by the command. Lot 3.15 may change `ci.yml` too: the second one to merge joins `main` first.

**Threat model.** Guarded against, as mistakes by a person or an agent:
- a change that declares its own files to be documents, or changes the command that decides;
- a text that steers an agent and passes as a document;
- a document whose change breaks a test on `main` unseen;
- a check that did not run and looks green: a missing table, a failed first step, an unknown file;
- a perimeter drawn too small in silence: each wider one has its reason, and a push on `main` runs every check;
- a list of accepted findings made longer to pass, or kept longer than needed.

Not guarded against; the layer that covers each one is named:
- a pull request that changes the hosted workflow itself, which GitHub reads from the merge commit: the review, and the merge script, which computes the kind again from `main`. Same limit as today;
- a document read by a test through a name built at run time or a folder listing that the table does not name: the push on `main` runs every test and shows it after the merge;
- a false reason in `accepted.yaml`: the review;
- a bad release of a tool: exact versions, the age rule and `check audit`.

**To be checked in the build** (not verified today): the same findings on Linux (first hosted run and the box); Knip inside the command sandbox; the first parent of the merge commit in hosted CI, and the kernel of `main` started from it; that no session changes `packages/kernel/src/loop/box-ci.ts` at the same time as S-3.

**Secret scan of the history** (user decision, 2026-12-24, relayed by the orchestrator). Each commit is checked once, so gitleaks does not read the whole history again.
- *Pull request*: `HEAD^1..HEAD` of the merge that GitHub made. *Push on `main`*: from the commit before the push to the new one. Merge commits are read in both (`-m`). The checkout keeps `fetch-depth: 0`: with a cut history the range would be wrong in silence.
- *Whole history*, two cases: `.gitleaks.toml` (rules and accepted list), a `.gitleaksignore` or the workflow that holds the pin changed in the range; and once when a project joins the factory, with a run by hand.
- *Range that cannot be computed*: whole history. No commit before the push, one that is not in the clone, one that is not an ancestor of the new head (forced push), or a run by hand.
- The range comes from a small script with its own tests, not from shell text in the workflow. A run still fails on an `ERR` line of gitleaks and when it does not say how many commits it read.
- Starting point: the whole history passed on `main` at `db4685da`. The two git hooks do not change, nor does the box (`main..head` already, REQ-062).
- *What this gives up.* A secret found on `main` makes one run red, and the next push is green while the secret is still there; until now every later run stayed red. The same holds for a run on `main` that was cancelled or failed for another reason: it is run again, never left. When the repository is private, the hosted job no longer runs on pull requests and the box takes the rules of `main`, so a new rule meets the old commits on the push to `main`, after the merge.

**Texts to amend, in the same pull request as `.github/workflows/ci.yml`**, so that no page describes a scan that does not run yet:
- `docs/analyses/security-checklist-w3-w5.md`, SEC-009, with a line "Amended" at the top: "CI runs an independent secret scanner (pinned by version and checksum, or an action pinned by SHA) over the new commits, merge commits included, and `fx check secrets` over the tree, on every PR and on `main`. The scanner reads the full history when its rules, its accepted list or its pin change, when a project joins the factory, and whenever the range of new commits cannot be computed".
- `docs/kernel/secret-guard.md`, row "CI job `secrets`", column "What it stops": "A secret in a new commit of the pull request or of a push on `main`, merge commits included. The whole history is read when `.gitleaks.toml` or the pin changes, when a project joins the factory, and when the new commits cannot be computed". Below the table: "A red scan on `main` is handled at once (see the leak procedure): the next run reads later commits only and does not show it again."
- `docs/decisions/ADR-0068-security-baseline.md`, section 1.4, line "CI", asks for the full history too: the same amendment, dated, with the user's decision.
