---
format: 1
id: REQ-098
type: improvement
title: "The test files a code pull request adds or changes run in the sandbox"
wave: W3
components: [kernel]
rules: [CODE-002, CODE-004, TST-001, TST-004, TST-005]
---
## Need
The tests of a code pull request opened by hand also run in the sandbox, and the merge is refused without that result (user, 2027-01-01: answer "A" to this question, asked in French). Then they were told the measure: one run of every test takes 23 minutes (measures.md). For this reason they chose the same day that, for a code pull request made by hand, **only the test files that the pull request adds or changes** run in the sandbox. This is all they said on it: the command, its place and the limits below are our reading.

Today the command sandbox runs the tests of the factory's own work only (the story loop and `fx request check`). Of a code pull request, `scripts/merge.ts` asks a macOS proof and `fx check sast`; `pnpm test:macos` runs without the sandbox. So a new or changed test of a pull request opened by hand can pass only outside the sandbox and reach `main`, where the next request check fails on it.

## Scope
- One command runs the unit and integration test files that a commit adds or changes against `main`, in the command sandbox, and keeps the result
- The merge refuses a code pull request that adds or changes a test file without a passing result for its head, and says so when no test ran
- The tests of the watcher move to a host folder, because they read the process table, which the sandbox refuses
- The written procedure puts the sandbox run before the macOS proof

## Out of scope
- A test file the pull request does not add or change: it does not run in the sandbox, also when the change breaks it there. A changed support file, fixture or test setting makes no other test run.
- A pull request that changes documents only: no run, and the merge does not ask.
- The tests of a host folder (`test/integration/host/`): they apply a sandbox themselves, or read the process table, and cannot run in one. CI runs them on Linux. The macOS proof runs those directly in a host folder of a package or of `scripts/` (S-1 widens it to every such folder), and in a subfolder only those the macOS list names.
- Using the result of `fx request check` instead of a run: the run is short.
- The macOS proof in the sandbox, and holding the order of the two runs in the merge.
- The merge queue (lot 3.10).
- Protecting the computer from a hostile test (see the threat model).

## Stories
- S-1 — One command runs the added and changed tests of a commit in the sandbox
- S-2 — The merge refuses a code pull request without that result

## Notes
Probe: probe.md

**Backlog entry**: P-65 of `docs/bootstrap/04-user-needs.md`.

**Items this request cites**: SEC-023, SEC-061, SEC-069, SEC-097, SEC-098, SEC-110, SEC-115, SEC-150.

- SEC-097: the install of the run is the one of the request check, in the sandbox and offline. No dependency runs a build script at install: `onlyBuiltDependencies` is empty in `pnpm-workspace.yaml`. That file is the one of the commit, as in a request check, so a pull request can add a name to it; the script then runs in the sandbox.
- SEC-061: the new inputs have a check of their form: the sha of `--head` is a full sha (S-1, AC-1), the paths are read from git with `-z` (S-1, AC-2), and the result file is read with a schema that refuses an unknown key (S-2, AC-1).
- SEC-098: nothing runs the command by itself on a pull request that the factory did not create: a session does. The command takes a commit and does not know where it comes from: who runs it holds this rule, as for the macOS proof. The limit is written in the command's page (S-1, AC-7).
- SEC-110: the install command is the one of the profiles of `origin/main`, here `pnpm install --offline --frozen-lockfile` (S-1, Behaviour and AC-6).
- SEC-023, SEC-069 and SEC-115 (every lot): no query, no upload and no change of a workflow.
- SEC-150 (review item): this list; each item names its place.

**Every code pull request is asked**, one of the factory too: the merge script cannot tell them apart in a way a branch could not fake. The request check of the factory already ran the tests of all its components in the sandbox (those of `scripts/` are in none: one test of the kernel runs them, in a copy of the repository and without the watcher's), so for it the run is mostly a second one of the changed files (our reading).

**Threat model.** What is protected: `main`, against a new or changed test that passes only outside the sandbox, or did not run. Who acts: a session or a person who opens a pull request by hand, by mistake or with too little care.

| Risk | What answers it |
|---|---|
| The pull request judges itself with its own kernel or settings | the command and the reader of the merge are the kernel of `main` with the settings of `main`, and a result names the commit of `main` it was made against: another one is refused (S-1, AC-6 and AC-13; S-2, AC-1 and AC-4) |
| Nothing ran and the result says pass | a given file that the report does not name, or where no test passed, fails; with no file to run the word is `none`, never `pass`, and the merge prints it (S-1, AC-3 and AC-5; S-2, AC-3) |
| The tests ran outside the sandbox | no option replaces the sandbox; the install and each run are handed to the one sandbox runner (S-1, AC-11), and the real one holds for the three (S-1, AC-8) |
| A test changes what the next one judges | the tracked files are compared with the commit before each runner and after the last one (S-1, AC-9); other files are not, see below |
| The result of another commit is taken | the result is kept under the commit (S-2, AC-1) |
| An agent writes a result | refused inside an agent run; the folder of the results is outside every clone and no sandbox writes it (S-1, AC-1 and AC-8) |

**Not protected.** This does **not** protect the computer from a hostile or careless test: the same tests already run outside the sandbox while the code is written, in the preflight and in the macOS proof. A change of the code that makes an unchanged test fail in the sandbox is not seen before the next request check. A test of the head runs in the process that writes the report, and the head holds the settings files of its test runner: a head that wants to fake its report can, and the review stands against that. Any process of the user outside a sandbox can write the result, as it can write a proof log. Nothing holds the order of the sandbox run and the proof. The host tests do not run. A run can write untracked files and the installed dependencies of its worktree, which the next run reads, and a change of a tracked file that it undoes before it ends is not seen. A test can still differ between the sandbox and CI. These limits are our reading: the user has not validated them by name.

**Prior art.** GitHub Security Lab, [preventing pwn requests](https://securitylab.github.com/resources/github-actions-preventing-pwn-requests/): run code of a pull request only where no secret or write right is in reach. Bazel [sandboxing](https://bazel.build/docs/sandboxing): an action that cannot be sandboxed should fail, not run unsandboxed; a sandbox that still reads the host does not hide it. Bazel [remote caching](https://bazel.build/remote/caching): a result is reused only when every input is the same; hence the commit of `main` is part of what a result must match. GitHub [secure use](https://docs.github.com/en/actions/reference/security/secure-use): a machine that persists can be changed by untrusted code; ours does, which is the first limit above.

**What lot 3.10 must follow** (our reading). Its queue runs no code of a pull request opened by hand (REQ-085): a session runs the command for one. For a pull request of the factory nobody else would run it, so the queue runs `fx check sandbox --head <sha>` after the passing review and before the macOS proof, and starts no proof without `pass` or `none`. REQ-085 (S-3) does not say it yet: it is amended before lot 3.10 is built. Both lots change `scripts/merge.ts`: they are not built at the same time.

**A new request, not an amendment of REQ-085**: it does not depend on the queue, and it is smaller.

**Time.** Every test took 23 minutes in the sandbox, in two lanes: the reason of the user's choice. The changed files of four merged pull requests (2 to 14 files) took from 38 seconds to about 6 minutes 20, on a Mac that ran another macOS proof at the same time (measures.md). The merge refuses a head that is behind `main`, so each merge to `main` makes every other open code pull request join it and run again.
