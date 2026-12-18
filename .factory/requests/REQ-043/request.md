---
format: 1
id: REQ-043
type: bug
title: Error hotfix - preflight before push, npx guard, macOS test markers, context stop that blocks, red pre-check, playbook rules and the reviewer effort trial
wave: W2
components: [kernel]
rules: [CODE-002, CODE-004, TST-004, TST-005]
---
## Need
Hotfix request of ADR-0067 for the repository part of the error root-cause study of 2026-12-16 (`factory-handoffs/error-rootcause.md` §4, changes 1, 3, 4, 6 and 7), as the user decided on 2026-12-16/17: preflight before any push, the fx loop gaps, the attack checklist, a context guard that stops new work at 60 %, and the reviewer back to effort high for one lot; plus three items the user added: the preflight runs `pnpm test:linux`, `npx` of a package that is not a dependency is refused, and `scripts/check-platform-tests.ts` finds the tests that use `withStoryRepo` or the specs gate.

Evidence (study §2): of 93 errors found in verify reports and handoffs, 45 were caught by the Opus verifier, most of them **omissions** that an existing cheap check would have caught (stale gates, records, a branch that conflicts with `main`, a flaky test seen twice); the security findings came one per verify round because no protection had a canary test; 45 sessions, then 4 more, ran past the 60 % context stop because the guard only reports (ADR-0069: "It never blocks"); the reviewer at effort medium had 21 refused-then-retried runs against 0 at high, the only effort signal, confounded with the wave change.

Measured on this checkout (`origin/main` `0d5050b`, `.factory/state/steps.jsonl`): 50 `red_refused` records, 30 of them with only `RED_LINT` and `RED_TYPECHECK` problems (24 `RED_TYPECHECK` and 20 `RED_LINT` occurrences); the second red attempt starts from an empty test folder (`discardChanges`, `src/loop/red.ts:158`). Reviewer runs in `runs.jsonl`: 115 at medium, 28 at high.

## Scope
- S-1: `scripts/preflight.sh` runs the cheap checks in a fixed order on the committed head and prints one summary block; `scripts/preflight-check.ts` checks a pasted block against a head commit. The status is computed, never typed by hand.
- S-2: the preflight's `npx` step refuses an `npx`, `pnpx`, `bunx`, `npm exec`, `pnpm dlx` or `yarn dlx` call, in the files that run commands, of a package that is not a dependency of the repository.
- S-3: `scripts/check-platform-tests.ts` requires the integration test files that call `withStoryRepo` or run the specs gate to be in the macOS list, unless they branch on the platform.
- S-4: the context guard refuses new tool calls at the stop (60 %, never more), except reading and writing the handoff and the coordination log; one canary test per protection claim.
- S-5: the red step runs the lint and type check on the test author's files before the red gate, and lets the author fix them on its own work instead of starting again from nothing.
- S-6: the playbooks state the platform and temp-folder rules, the fix-round `it.each` rule and the canary rule; an attack checklist file for security work.
- S-7: the reviewer runs at effort high for one lot, compared by `fx runs report --agent reviewer --by effort` (a computed comparison); `--by request` reports the gates' verifier runs apart (spec-audit row C-25).

## Out of scope
- Change 3b, earlier and dependent stories' tests in the green check: done by REQ-015/S-3 (`runChecks`, `src/loop/green.ts:38-46`; `impactedTestFiles`, `src/loop/story-tests.ts:167`). Its gap, a test that drives the command line as a child process imports no source and is missed (`componentImports`, `src/loop/story-tests.ts:153-165`), is proposed for a later request.
- Change 3c, undoing an agent's work after a failed or usage-limited run: the agent cannot commit (`.git` read-only, `src/engine/claude-code-run.ts:239`); the kernel commits only after a passing gate (`src/loop/red.ts:178`, `src/loop/green.ts:132`); the next step discards leftovers (`discardLeftovers`, `src/loop/discard.ts:10`); the fix round resets a failed round (`resetRound`, `src/loop/fix.ts:115-119`). The REQ-029/S-2 defect of the study predates these.
- Change 3e, the story cost cap without specs-gate runs: done by REQ-041/S-3 (`attemptRuns`, `src/measure/caps.ts:27-33`).
- Change 3f, engine error reasons: done by REQ-025/S-2 (`RunRecord.reason`, `src/measure/record.ts:57`; `deriveReason`, `src/measure/claude-code-output.ts:136-152`). The 38 records without a reason were written before it (no reason up to `runs.jsonl` line 865, 2026-12-14; a reason on every error record from line 1105).
- The orchestrator's process parts of changes 1, 2, 4, 5, 6, 7 and 8 (brief template, pacing, model grid, when to start a verify): memory and handoff files, not the repository.
- The study's "extract-cites/recompute", "fresh-clone run for recipes" and "commit-msg rule" preflight items: their tools live outside the repository (`factory-tools`); the preflight carries the records check itself (S-1, `records` step).
- Blocking `npx` inside an agent's shell command at run time: a shell command can hide a call (`sh -c`, variables, encodings), so the hook could not keep that claim; S-2 checks the committed files, which a script can read completely.
- Spec-audit rows C-15, C-26, C-28 and C-30: see Notes.

## Stories
- S-1 — A preflight script runs the cheap checks on the committed head and prints a summary a script can check
- S-2 — The preflight refuses npx and dlx calls of a package that is not a dependency
- S-3 — check-platform-tests requires withStoryRepo and specs-gate test files in the macOS list
- S-4 — The context guard refuses new tool calls at the stop, except the handoff
- S-5 — The red step lets the test author fix its lint and type errors before the red gate
- S-6 — The playbooks state the platform, fix-round and canary rules, and an attack checklist exists
- S-7 — The reviewer runs at effort high for one lot, compared by a computed report

## Notes
**Count of stories.** ADR-0067 rule 3 asks for one story per hotfix request; this request holds one story per change of the study, as REQ-039, REQ-040 and REQ-041 did, at the size the orchestrator's brief of 2026-12-18 sets (6 to 7). S-2 depends on S-1 (it adds a step to the preflight); the other stories depend on none and share no source file.

**Determinism.** The preflight's status is a summary block computed by the script from the commands' exit codes and the head commit, and `scripts/preflight-check.ts` refuses a block whose head is not the pull request's head, whose result does not follow from its steps, or that is missing (S-1). The reviewer trial's comparison is `fx runs report --agent reviewer --by effort`, computed from `runs.jsonl` (S-7), not a figure typed in a file.

**Security work protocol (study change 4).** S-2 and S-4 are protections: each protection claim has its canary acceptance criterion, and the self red-team pass below was done on the specs. The attack checklist file is S-6.

**Self red-team pass (S-2, the npx guard).**
- Fallback paths: a call written another way (`npx -y`, `npx --package=<p>`, `npx -p <p>`, a pinned `<dep>@<version>`, `npm exec`, `npm x`, `pnpx`, `bunx`, `pnpm dlx`, `yarn dlx`, `bun x`, `npm create`, `npm init <p>`, `pnpm create`, `yarn create`, `bun create`, a line continuation, a call inside quotes as in `sh -c "npx …"`, a call in a program such as `execSync("npx cowsay")`): each is a canary of S-2 AC-2. A `dlx`, `create` or `init <p>` call always downloads: always refused. The scanned files include the program files under `scripts/` and `packages/*/src/`; only the two checker files are left out, by name.
- Overrides: no flag, variable or allowlist file turns the step off; a package named by a variable (`npx $TOOL`) cannot be checked and is refused. Adding the package to `devDependencies` passes, on purpose: that is a reviewed dependency change.
- Fail-open: an unreadable `package.json` is a `fail`, not a `skip`.
- Residual: a command built at run time by a program, and the argument-array form (`spawn("npx", ["cowsay"])`), are not seen; none exists today; the scanned file kinds are listed in S-2.

**Self red-team pass (S-4, the context stop).**
- Links and TOCTOU: a handoff write is allowed only when the real path of the target's folder is inside the real path of the handoff folder and the target, if it exists, is not a symbolic link (canaries S-4 AC-2: `..`, a linked file, a linked folder, a relative path). A target that cannot be resolved (a folder that does not exist yet) is a deny, not an error, so it cannot fall into the fail-open (canary AC-2). Residuals: a hard link made before the stop passes the "not a symbolic link" check; a process started before the stop could swap a path between the check and the write; the guard does not control processes it did not see start, said in ADR-0069.
- Fallback paths: every tool but `Read`, `Grep`, `Glob`, `TaskStop`, `KillShell` (they only stop work) and the allowed `Write`/`Edit` is refused at the stop, so `Bash`, `Agent`, `NotebookEdit`, MCP tools and unknown tool names are refused (canary AC-1). Subagents keep their own context and are not measured (unchanged ADR-0069 rule); the main session cannot start a new one at the stop (`Agent` refused).
- Overrides: the local tuning file and the repository file cannot lift the stop above 60 % (`resolveBounds` caps `stopMax` at the built-in 60, `scripts/context-guard.mjs:105`; canary AC-3); a handoff folder that is the file-system root, the home folder, a folder holding the project, or a folder inside the project or the main checkout allows no write (canary AC-3). `FACTORY_CONTEXT_WINDOW` and `FACTORY_HANDOFF_DIR` come from the session's launch environment, which a tool call does not change.
- Secrets readable by agents: none involved.
- Fail-open, on purpose: an error, a missing transcript or an unknown input shape gives no decision (exit 0), as ADR-0069 decided for the guard, and the hook command keeps `|| true`. A guard that failed closed would stop every session of the repository on one bug; the 60 % rule is a cost and quality limit, not a security boundary. Canary AC-4 proves that the fail-open path is the documented one and that it logs the error.
- Enforcement: the canaries AC-1 to AC-4 test the guard's output; AC-5 is a host test (pinned Claude Code, fake model, `bypassPermissions`, the mode the unattended children run in) that proves Claude Code does not run a denied `Bash` call and gives the reason to the model. If AC-5 fails on a Claude Code version, ADR-0069 says the stop is advisory for that version (the `PostToolUse` stop message stays) until it passes again.

**Spec-audit Table C rows** (`factory-handoffs/spec-audit.md`, checked in the code on 2026-12-18).
- Folded: C-25 into S-7 (`buildReport` groups by the request prefix only, `src/measure/report.ts:66`).
- Partly folded: C-20. Its "no tests for the two scripts" is not right: `scripts/test/unit/context-guard.test.ts`, `scripts/test/integration/context-guard.test.ts`, `scripts/test/unit/context-cost.test.ts` and `scripts/test/integration/context-cost.test.ts` exist; S-4 adds the stop's tests. The daily scheduled `context-cost` task is machine-local, not in the repository.
- Left out, proposed as one later kernel request (W2 is too long for new scope): C-28, `fx story restart` refuses at the cap even when the work is done (`planRestart`, `src/story/restart.ts:83-84`); C-30, the specs-gate verifier runs once, with no usage-limit check, so a missing verdict or a usage limit ends `VERDICT_INVALID` (`src/cli/commands/gate.ts:177-181`); C-26, `land` re-runs the build gate and never reads overrides (`src/loop/land.ts:71-74`), by design, so the fix is a documentation line of `fx gate override`, not code; C-15, the hotfix overlap check of ADR-0067 rule 7 in the spec writer's playbook, a process rule.

**Overlap** (ADR-0067 rule 7), checked on 2026-12-18: no `fx/*/integration` branch is in flight on `origin/main` for these files. REQ-042 (TypeScript 7, specs in progress in its own worktree) may change `package.json`, `pnpm-lock.yaml`, the TypeScript configuration and type errors anywhere in `packages/kernel/src`: HYPOTHESIS until its specs merge; a merge of `package.json` with S-1's scripts is a hand resolution that keeps both. Inside this request: S-1 `scripts/preflight.sh`, `scripts/preflight.ts`, `scripts/preflight-check.ts`, `.github/pull_request_template.md`; S-2 `scripts/npx-check.ts`, `scripts/preflight.ts` (after S-1); S-3 `scripts/test-platform.ts`; S-4 `scripts/context-guard.mjs`, `.claude/settings.json`, `docs/decisions/ADR-0069-session-context-guard.md`, one line of `scripts/macos-integration-tests.txt`; S-5 `packages/kernel/src/loop/red.ts`, `packages/kernel/src/story/prompts.ts`, `packages/kernel/src/story/steps.ts` (one optional field), `packages/kernel/playbooks/prompts/red-check.md`, one line of `scripts/macos-integration-tests.txt`; S-6 `packages/kernel/playbooks/test-author.md`, `packages/kernel/playbooks/reviewer.md`, `packages/kernel/playbooks/prompts/fix-red.md`, `docs/kernel/attack-checklist.md`; S-7 `.factory/project.yaml`, `packages/kernel/src/measure/report.ts`, `packages/kernel/src/cli/commands/runs.ts`.

**Fail before the code.** Each AC fails on `origin/main` (`0d5050b`); each story's Notes say how.

**Size.** Each story about 2 to 4 USD of build, under the 5 USD story cap (ADR-0066); S-1 is the largest.

**Environment of these specs.** The specs worktree had no installed dependencies and the offline store lacks `eslint` 10.17; by the orchestrator's ruling of 2026-12-18, `node_modules` folders were links to the build clone `factory-b041`'s, kept out of git.

**Open questions.**
- `shellcheck` is not installed on the orchestrator's Mac: S-1's `shellcheck` step fails on any branch that changes a shell file until the user agrees to install it (`brew install shellcheck`) or decides the step is dropped. It must be settled **before S-1 is built**, since S-1's own branch adds `scripts/preflight.sh`. Recommendation: install it; it is the standard shell linter, maintained, offline, and can be removed with one command. Alternative: run `shellcheck` in CI instead of locally (the GitHub Ubuntu runner image is said to ship it, HYPOTHESIS, unchecked), and drop the local step.
- The reviewer trial (S-7) starts with the first lot built after REQ-043 lands; which lot that is follows the wave plan, not this request.
