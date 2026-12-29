---
format: 1
id: REQ-077
type: improvement
title: "Faster checks and CI, and the gaps left in the repository's tools"
wave: W3
components: [kernel]
rules: [CODE-002, CODE-004, TST-001, TST-004, TST-005]
---
## Need
[REQ-074](../REQ-074/request.md) and its review left gaps in the checks, the CI, the scripts and the dependencies. The user pays for them at each build and each pull request, in time and in runs made again.

- On macOS, a sandboxed command that reaches `/usr/bin/git` first starts Apple's launcher at each git call: 1.6 s in place of 12 ms ([probe](probe.md)).
- The CI test job takes up to 17 of its 20 minutes. A run over the limit refuses a pull request whose code is right.
- CI does not run `pnpm unused`, and one case of the merge rule has no test.
- Two workarounds of TypeScript 7.0 are still in the repository.

## Scope
- A sandboxed command on macOS reaches git without Apple's launcher
- By hand in the pull request, with no story (H-1 to H-5 of `Notes`): one missing test of the merge rule, the proof of S-1 on macOS, `pnpm unused` in CI, the CI tests in parallel parts and the end of two TypeScript workarounds

## Out of scope
- The import cycles with Knip 6.58.0, and the changed files that a review session says it read but never displayed: both change `packages/kernel/src/loop`, so they belong to REQ-079. Two requests never change that folder at the same time.
- The cache of the test-author stays at 5 minutes: over 30 runs of REQ-069, REQ-070 and REQ-074, a 1-hour cache would cost 46.61 USD in place of 38.31 (+21.7 %, computed from the run records); the one costly run had two tool calls of more than 5 minutes.
- Agent sessions, which run in the sandbox of Claude Code: not measured, not changed.
- The marker `"gate", "specs"` of `scripts/test-platform.ts` stays. Its one false match, on plain data, is already worked around in `packages/core/test/integration/cli/service.test.ts`. A narrower text rule could not tell plain data from a list that is run, so a test that needs macOS could stop running there.

## Stories
- S-1 — A sandboxed command on macOS finds git before Apple's launcher

## Notes
**Items this request cites**: SEC-089, SEC-099, SEC-110, SEC-114, SEC-115, SEC-117.

- SEC-089: S-1 changes one variable of the environment of a sandboxed command; no read or write right changes (S-1 AC-1).
- SEC-114 and SEC-115: the changed workflow keeps pinned actions, `permissions: contents: read`, `persist-credentials: false` and a time limit on every job; zizmor passes (H-4).
- SEC-117: the two required checks of the ruleset "Protect main" keep their names (H-4).
- SEC-099 and SEC-110: the lockfile loses one entry and gains none; CI still installs with `--frozen-lockfile` (H-5).

**Probe**: probe.md

**Order.** This request changes no file under `packages/kernel/src/loop` and may be built beside REQ-076 and REQ-078.

**By hand in the pull request** (no story, no agent writes them). Each item says when it is done.

- **H-1, the merge rule.** Done when the case "refuses a code pull request without the check %s" of `packages/kernel/test/unit/scripts/merge.test.ts` also gives `check missing: <name>`, alone, with the review gate `pass` and no review report, for each check, `CodeQL` included. The code is right today: show once that the new part fails when `scripts/merge.ts` does not require `CodeQL` under a `pass`, then undo that.
- **H-2, the proof of S-1.** Done when a host test in `packages/kernel/test/integration/host/command-sandbox-git.test.ts`, run with the `PATH` `/usr/bin:/bin`, shows that inside the sandbox `command -v git` names one of the two folders of S-1, `git rev-parse HEAD` exits 0 and the output holds no `xcrun_db`; and the pull request gives the time of 13 git calls in one sandboxed shell before and after (probe: 21.7 s and 0.12 s). The case is added to the existing file, inside `describe.runIf(process.platform === "darwin")`; the existing case stays; the pull request shows the new case as run, not skipped, in `pnpm test:macos`.
- **H-3, `pnpm unused` in CI.** Done when `pnpm unused` runs after `pnpm typecheck` in the CI job that runs lint, the required check needs that job, and the step passes on the pull request; `box/checks.yaml` lists `unused` at the same place; `packages/kernel/test/integration/box/box-checks-file.test.ts` no longer names it as a check of the box only; `docs/kernel/code-quality.md` says that CI runs it; and the header comments of `box/checks.yaml` and `ci.yml` describe the new jobs.
- **H-4, the CI tests in parallel parts.** Done when all of these hold.
  1. `.github/workflows/ci.yml` has one job named exactly `Lint, typecheck, test`. It has `if: always()`, needs every job that holds a part of today's job, and fails unless each result is `success`. A test runs its script with `success`, `failure`, `cancelled` and `skipped`: only all `success` exits 0. (GitHub counts a skipped required check as passed.) The results reach the script through `env`, not through `${{ }}` in `run`. The script also exits 1 for an empty or missing list of results and for any unknown value. A test reads `ci.yml`: the `needs` of this job holds every job except `secrets` and itself, the script receives the result of each of them, `if` is exactly `always()`, and no job or step of the workflow has `continue-on-error`.
  2. The integration files of Linux run in 3 parts, `--shard=<i>/3`, with `fail-fast: false`; each part installs bubblewrap, socat and the AppArmor profile. The unit tests, the two guard scripts of the tests and the mutation dry run run once. A test reads that the parts are 1 to N for the divisor N.
  3. On the CI run of the pull request, the test files of the three parts add up to the files that `vitest list -c vitest.integration.linux.config.ts --filesOnly` prints on that head, and each job ends in less than 12 minutes (today 15 min 47 s for one job, run 52406252221).
  4. `scripts/ci-infra-rerun.ts` still asks for the re-run when a part got no runner: the required job fails then too, without the "not acquired" note. `decide` leaves out the job `Lint, typecheck, test` only when it does not have the note itself, at least one other job failed, and every other failed job has the note; in every other case the job counts, and the existing cases of `scripts/test/unit/ci-infra-rerun.test.ts` stay unchanged. A new case there shows the job left out (today the answer is "not a runner failure").
  5. `pnpm test:linux` and `pnpm test:box` still run every test in one command, and the job `Secret scan (gitleaks)` keeps its name. The tests that read `ci.yml` follow the new jobs without losing a check: `unit/toolchain/check-toolchain-pins.test.ts`, `integration/toolchain/ci-sandbox.test.ts`, `ci-linux-sandbox.test.ts`, `gate-canaries-build.test.ts`, `integration/host/toolchain/mutation.test.ts` and `integration/box/box-checks-file.test.ts`, all under `packages/kernel/test/`. A test splits the script `test:linux` of `package.json` on `&&` and shows that the CI jobs run each of its commands exactly once; the integration command counts as its 3 parts, with the same config file and no other filter.
- **H-5, the TypeScript workarounds.** Done when `typescript6` is in no `package.json`, not in `pnpm-lock.yaml` and in no import; `prompts-sentences.test.ts` reads the source with the API of TypeScript 7.1 (`typescript/sync`, `typescript/ast/is`); `stryker.config.json` has no `tsconfigFile`; `pnpm typecheck`, that test and `pnpm mutation --dry-run` pass; and row P-43 of `04-user-needs.md` and row D-63 of `W2-debt.md` say that the lint redirect of `.pnpmfile.cjs` is what stays. `typescript-pins.test.ts` no longer exempts `typescript6`: no importer entry of the lockfile resolves to a 6.x build. A person makes the lockfile again outside the sandbox. If the dry run fails without `tsconfigFile`, that setting stays and the rows say why.
