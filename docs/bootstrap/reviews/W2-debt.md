# W2 debt register

- Date: 2026-12-22 (lot 2.20). Source: the close-out debt audit of `main` at `a493f1cb`; 84 open rows, each with one decision. The 51 with no trace in the repository come first, then the partly traced, then the traced.
- Paths without a prefix are under `packages/kernel/src/` or `packages/kernel/`. Severity `n/r`: not rated.
- The W3 candidates noted on 2026-12-22 (verify reports of pull requests 181, 185, 186 and 188, the Linux socket test, the sign-in command) are rows of this table.

## W3 lot groups

Each group becomes one or more requests when W3 is planned; the plan is not changed here.

| Group | Covers |
|---|---|
| debt-kernel | story loop, landing, specs commands, readers of project files |
| debt-gates | deterministic gates, specs-gate checks, story texts |
| debt-tests | mutation score, weak or platform-only tests |
| debt-security | sandbox, records of a public repository, box CI bypasses |
| debt-box | factory box and installer |
| debt-ci | CI scripts and reports |

## Audit rows

| id | severity | defect | file:line | decision |
|---|---|---|---|---|
| D-12 | LOW | `workspace.test.ts` / `probe-cli.test.ts` race on `.spike-probe-*` in the repo root (load flake: REQ-001 AC-1/AC-2; ENOENT in repo copy) | `packages/spike/test/integration/probe-cli.test.ts:94` | fixed in lot 2.20 |
| D-20 | LOW | Chained `.only/.skip/.todo` after an exempt `describe.runIf` in the host folder passes DISABLED_TEST; `it.skipIf(process.platform)` exempts a whole … | `check/test-rules.ts:87` | W3 debt-gates |
| D-22 | LOW | Specs gate does not require `scripts/macos-integration-tests.txt` in `predicted_files` when a story adds `withStoryRepo` tests (5 occurrences) | `packages/kernel/playbooks/test-author.md:46` | W3 debt-gates |
| D-24 | LOW | `storyCommits` uses `diff-tree` without `-z` (quoted paths escape COMMIT_ORDER) and `rev-list --no-merges` (merge commits invisible) | `packages/kernel/src/loop/land.ts:25` | W3 debt-kernel |
| D-25 | LOW | Check-then-merge gap at landing: a commit added during the gate is merged unchecked (pre-existing) | `packages/kernel/src/loop/land.ts:120-143` | W3 debt-kernel |
| D-27 | LOW | `host-tests.ts` hardening: symlink/gitlink/mode-only changes exempt by name; coverage reads host test titles; test-file regex defined twice | `packages/kernel/src/loop/request-check.ts:63` | W3 debt-gates |
| D-28 | MEDIUM | `fx spec breakdown` on a request without a `## Stories` section runs planner and verifier, then fails in `amendSpec` (SECTION_MISSING not filtered) | `packages/kernel/src/loop/amend.ts:145-147` | the paid verifier run is fixed by REQ-055 (PR #191); the rest is row F-1 |
| D-29 | n/r | Merge-conflict on union-type additions (e.g. `StepName`) between parallel integrations: no retry cause fits; land could auto-resolve | `loop/land.ts:136-139` | W3 debt-kernel |
| D-33 | n/r | fx runs started as session background tasks die; always detach (nohup setsid) | — | lot 2.20, `reviews/W2.md` |
| D-38 | LOW | REQ-033 advisories: `parseBacklog` YAML warning on stderr; `readWorld` decides started/baseMoved in the io layer instead of pure functions | `packages/kernel/src/story/schedule-world.ts:78-81` | W3 debt-kernel |
| D-39 | LOW | REQ-026/S-2 advisory: pure decision `sandboxPath` lives in the io folder `src/engine/env.ts` | `packages/kernel/src/engine/env.ts:66` | W3 debt-kernel |
| D-41 | LOW | FIX-95 `worktreeOf` fails on paths with a newline, so `git()` runs without GIT_DIR pinning (unreachable today) | `packages/kernel/src/story/worktree-git.ts:18` | dropped: a risk already accepted, the path cannot be reached today |
| D-43 | LOW | FIX-99 / FIX-100 hiddenPaths with two roots untested end to end; `FX_EXTRA_SESSIONS_ROOT` undocumented, relative value silently dropped | `engine/sandbox-paths.ts:188-198` | W3 debt-security |
| D-49 | LOW | verify-161 (REQ-044) kernel robustness: wrong-shaped JSON record crashes `fx status` (tokenTotal); `show()/names()` read any git error as absent; … | `measure/status.ts` | W3 debt-kernel |
| D-50 | NIT | verify-161 nits: runCheck splits the message on `: `; `pr_opened` url passed unvalidated to `gh pr view`; renderer prints `2.0` as `2`; `--wave W9` … | `cli/commands/status.ts` | W3 debt-kernel |
| D-51 | LOW | verify-164 (REQ-046): `filesUnder` changed kernel-wide outside predicted_files; `baselineFailures` runs host tests without `isHostTest` filter; … | `loop/story-tests.ts:110` | W3 debt-kernel |
| D-52 | NIT | verify-164 nits: leftover red-time cast in integrity.test.ts; AC-2-titled test checks list sort; `mayChange own.length <= 1` unstated; AC ids sorted … | `story/fix.ts:117` | W3 debt-kernel |
| D-53 | LOW | verify-166 (REQ-032) LOW: designer-written checklist outside quoted data (`prompts.ts:422`); readiness hint `fx design validate` refused … | `cli/commands/design.ts:16` | W3 debt-kernel |
| D-54 | LOW | verify-166 record-keeping LOW/NIT: amendment trail understates S-6/S-7 edits; short sha in a correction record; bidi controls unescaped; unused … | — | dropped: it concerns past records, which are append-only |
| D-55 | LOW | verify-159 (REQ-031): corrections record names the wrong commit (c078984 -> 381a2f8); S-3 and S-6 ran past the 5 USD story cap with no recorded ruling | — | lot 2.20, `reviews/W2.md` |
| D-56 | NIT | verify-159 nits: `neutralise` handles only CR/LF/CRLF; hidden-write defence only in `planner.ts`; project.yaml comment alignment; correction … | `story/prompts.ts:349` | W3 debt-kernel |
| D-59 | LOW | verify-162 (REQ-046 specs): second paid attempt kept in the fix round (documented); `commitAll` (`git add -A`) does not exclude the host folder … | `packages/kernel/src/loop/worktree.ts:44` | W3 debt-kernel |
| D-62 | LOW | verify-153 R3-L4: S-4 amend cf4c4f7 gated without the specs verifier | — | dropped: a past amendment of a landed story, nothing left to change |
| D-67 | LOW | verify-148 (REQ-041): S-2/AC-3 `rm .fx/proofs` untested on run-failure, pause, invalid-review exits; done by REQ-058 (S-2): the three exits are tested | `loop/review.ts` | fixed by REQ-058 |
| D-72 | LOW | verify-131/132 (box) LOW: ADR amendment 14 wording; `template-check.sh` not run by CI; `box-status.sh` reports only the full firewall unit; … | `box/host/box-up.sh:53` | W3 debt-box |
| D-82 | LOW | REQ-034 specs verify residuals: restart append order; `fx request pr` push needed for `pr_opened` on main; unguarded `fx story run` between restart … | — | W3 debt-kernel |
| N-1 | MEDIUM | A test command that writes no report still gives a committed red (verify-pr-188 f1) | `packages/kernel/src/story/red.ts:113` | fixed by REQ-055 (PR #191) |
| N-2 | MEDIUM | A failed provision hides the recipe version: BOX_AHEAD refusal lost (verify-pr-186 round 2 f1); MUST be fixed before recipe 5 Must be fixed before any recipe 5. | `box/install.sh:19` | W3 debt-box |
| N-16 | LOW | Replay writes outside the replay tree if `scripts/` is a committed symlink (175 L-3) | `packages/kernel/src/loop/review.ts:83-90` | W3 debt-security |
| N-17 | LOW | Predicted-file test-folder check void for a component path ending `/` or `.` (175 L-4) | `packages/kernel/src/gate/decisions.ts:36` | W3 debt-gates |
| N-18 | LOW | Weak assertions in fix-budget-host and correct-route (175 L-5) | `test/integration/story/fix-budget-host.test.ts:40` | W3 debt-tests |
| N-19 | LOW | Stop-hook fail-open canary runs only on macOS (181 LOW-A) | `test/integration/story/red-check.test.ts` | W3 debt-tests |
| N-20 | LOW | efficiency-report has no `--since`: no comparable baseline; header lacks three kinds (181 LOW-B, LOW-C) | `scripts/efficiency-report.ts:158-197` | W3 debt-ci |
| N-21 | LOW | Reused verdict still hidden by some commands (181 LOW-D) | `loop/design-session.ts:75-82` | W3 debt-kernel |
| N-22 | LOW | REQ-050/S-2 story no longer describes the script output (181 LOW-E) | `.factory/requests/REQ-050/stories/S-2.md:25` | W3 debt-gates |
| N-23 | LOW | Box CI: links differing only in invalid UTF-8 bytes bypass the link rule (178 L-1) | `packages/kernel/src/loop/box-ci.ts:210` | W3 debt-security |
| N-24 | LOW | Unbounded output of a sandboxed command crashes the kernel above ~512 MiB (178 L-2) | `packages/kernel/src/loop/sandboxed.ts` | W3 debt-security |
| N-28 | LOW | box-up.sh ignores LIMA_HOME; fixed SSH port blocks a second box | `box/lima/factory.yaml:23` | W3 debt-box |
| N-29 | LOW | A land conflict on one file costs a whole story redo | `packages/kernel/src/loop/land.ts:136-139` | W3 debt-kernel |
| N-30 | LOW | pricing-page: quadratic regex on a line of spaces; leading zero accepted; atomic write untested; readPage heading variants (184 f2-5) | `packages/kernel/src/measure/pricing-page.ts:20` | W3 debt-ci |
| N-31 | LOW | Pricing workflow: `gh pr list` has no --limit; a load failure reads as "absent or retired model" (185 N1, N2) | `.github/workflows/pricing-check.yml:62` | W3 debt-ci |
| N-32 | LOW | Box installer and guard: untested branches; `~/.local` link followed; unescaped `$()` in the install line; code 127 read as missing limactl (186 f3-f6) | `packages/kernel/src/loop/request-check.ts:156-160` | W3 debt-box |
| N-33 | LOW | Signed manifest with NUL bytes accepted; `accepted_at` any string (186 f8, f9) | `scripts/install.sh:116` | W3 debt-box |
| N-34 | LOW | A missing HOME or TMPDIR gives a raw ENOENT exit 2 (fails closed) | `packages/kernel/src/cli/main.ts:28-35` | W3 debt-kernel |
| N-36 | LOW | Unresolved alias gives line 1 while docs promise the parser line; schedule path on a broken file untested; command list incomplete (187 f1-f3) | `packages/kernel/src/story/config.ts:245` | W3 debt-kernel |
| N-37 | LOW | Refused (126) run: fix-round guard untested; land drops the message; request check attributes failures from a refused report; PROOF message and whole-review failure (188 f2-f6) | `packages/kernel/src/loop/fix.ts:104` | W3 debt-kernel |
| N-38 | LOW | No CI test proves Unix socket and network denial for Linux agents (AC-9 is darwin only) | `packages/kernel/test/integration/host/agent-sandbox.test.ts:68` | W3 debt-security |
| N-39 | LOW | REQ-045/S-2 text does not name the sockets and `claude-empty-*` folders Claude Code makes outside the session folder | — | W3 debt-gates |
| N-40 | LOW | Platform guard false positive on a literal inside a test assertion (residue of D-21) | `scripts/test-platform.ts:14-28` | W3 debt-gates |
| N-41 | LOW | Docs still say `claude login` (command is `claude auth login`) | `box/README.md:20` | fixed in lot 2.20 |
| N-45 | INFO | A sandbox failure in a box was hidden by tests with a fake `run`: such stories need one real run (lesson of REQ-051/S-5); box recipes need a rehearsal on a throwaway VM | — | lot 2.20, `reviews/W2.md` |
| D-32 | n/r | Cost caps mix specs-gating and build spend; committed story cap 5 USD too low once a restart is needed; amend mid-review voids a paid review; lot … | — | lot 2.20, `reviews/W2.md` |
| D-37 | LOW | REQ-045/S-2 lows: `scripts/check-toolchain-pins.ts` throws (EISDIR/EACCES) on an unreadable `box/versions.env`; no live canary for `/run/user/<uid>` … | `scripts/check-toolchain-pins.ts:31` | W3 debt-box |
| D-42 | LOW | FIX-85 REQ-032/S-7 breakdown readiness skips the gateStatus rule: reason `stale` instead of `not-gated` for a file added after the gate | `packages/kernel/src/story/design.ts:23-28` | W3 debt-kernel |
| D-83 | INFO | REQ-034 build verify: appended state-only commit could carry a forged `request_checked` record (inherent to in-repo records) | — | W3 debt-kernel |
| N-15 | LOW | Aliased import of a platform wrapper and other call forms escape the guard (175 L-2) | `scripts/test-platform.ts:68-70` | W3 debt-gates |
| N-43 | INFO | Box "First box run" and factory-box/gate deferred (user ruling); box does not post a status | `docs/install/factory-box.md` | lot 2.20, `reviews/W2.md` |
| N-44 | MEDIUM | Claude Code pin 2.1.307 predates the 5.6 models (32K max_tokens, 200K window). Raised from LOW on 2026-12-23 (REQ-063): seen in each container run, where the engine also reports a wrong price; a large story could reach that window. To settle before `container` becomes a default | `box/versions.env` | W3 debt-box |
| D-13 | LOW | Stryker excludes tests that read source text (`run-specs-plan.test.ts`, `equivalents.test.ts`); equivalent mutants are pinned by line number and … | `measure/mutation.ts:104-130` | W3 debt-tests |
| D-14 | MEDIUM | `green.ts` computes the changed files before refreshing intent-to-add: a moved file reads as unclassified and burns `max_green_runs` | `packages/kernel/src/loop/green.ts:42` | W3 debt-kernel |
| D-15 | LOW | Green start discards uncommitted inputs made outside the sandbox (REQ-042 lockfile lost once) | `packages/kernel/src/loop/discard.ts:9-14` | W3 debt-kernel |
| D-16 | MEDIUM | Fix-round test author does not see the review finding text (RED_AC_UNCOVERED / PROOF_STILL_FAILS root cause) | `packages/kernel/src/story/prompts.ts:191` | W3 debt-kernel |
| D-18 | LOW | Defect output and kernel-written records carry absolute home paths (up to 4000 chars into `steps.jsonl`) | `loop/util.ts:12` | W3 debt-security |
| D-19 | MEDIUM | `if (...) { it(...) }` wrapper evades DISABLED_TEST / TST-003 entirely | `packages/kernel/src/check/test-rules.ts:88-99` | W3 debt-gates |
| D-23 | LOW | Specs gate does not list existing tests that pin a changed prompt/template text ('Existing tests to update', FIX-CANDIDATE 9) | `playbooks/spec-writer.md:34` | W3 debt-gates |
| D-60 | LOW | verify-153 (REQ-043) residuals: macOS firmlink path lifts context-guard write bounds; `preflight.ts` ignores git exit status and accepts a line added … | `scripts/context-guard.mjs` | W3 debt-security |
| D-61 | LOW | verify-153 R3D-L1 / FIX-CANDIDATE: `npx --verbose cowsay -p vitest` passes (switch before the command + `-p <declared>` hides the command) | `scripts/npx-check.ts` | W3 debt-gates |
| D-63 | LOW | verify-154 (REQ-042) TS 7 workarounds: type-aware lint on TS 6.0.3 via alias; no tracked removal of `typescript6` alias, `.pnpmfile.cjs`, Stryker … | — | W3 debt-ci |
| D-76 | NIT | verify-156 R2-N1: P-40 says four requests have `request_checked` with no `pr_opened`; the count is five | `docs/bootstrap/04-user-needs.md` | fixed in lot 2.20 |
| D-77 | LOW | verify-156 R2-L1: P-40/P-37 promise a weekly/CI exit-check that lot 2.19 no longer delivers (moved to 2.20) | `.github/workflows/exit-check.yml:4-5` | fixed in lot 2.20 |
| D-85 | LOW | Orphan remote branches: 163 remote branches, 160 already merged into origin/main; 2 unmerged dependabot TypeScript 7.0.2 branches; stale local … | — | lot 2.20, branch clean-up |
| N-3 | MEDIUM | No wall-clock limit on an agent run (review hung twice in REQ-048) | `engine/claude-code-run.ts` | W3 debt-kernel |
| N-4 | LOW | The disabled-test check misses a command dropped on Linux by a conditional array (verify-pr-171 LOW-1) | `packages/kernel/test/integration/host/command-sandbox-own-tests.test.ts:33-35` | W3 debt-gates |
| N-5 | LOW | Platform-neutral assertions moved into darwin blocks (verify-pr-171 LOW-2) | `host/request-check-install.test.ts:82` | W3 debt-tests |
| N-6 | LOW | REQ-033 non-macOS branches of "never skipped" ACs run nowhere (verify-pr-172 L-1) | — | W3 debt-tests |
| N-7 | LOW | `syncDirty` ignores all `.fx/`; a staged rename into it hides its source (172 L-2) | `packages/kernel/src/story/sync.ts:100` | W3 debt-kernel |
| N-9 | LOW | `baseMovedFiles` broader than spec; guard looser than spec (172 L-5, L-6) | `packages/kernel/src/story/schedule-world.ts:214` | W3 debt-kernel |
| N-10 | LOW | REQ-028/S-7 text no longer matches the pid-named probe folder (172 L-7) | `.factory/requests/REQ-028/stories/S-7.md:21` | W3 debt-gates |
| N-11 | LOW | No command withdraws one review proof of an unlanded story | — | W3 debt-kernel |
| N-12 | LOW | `landStep` ignores overrides.jsonl | `packages/kernel/src/loop/land.ts:120-143` | W3 debt-kernel |
| N-13 | LOW | macOS check sandbox blocks setuid /bin/ps; document in test rules | — | W3 debt-gates |
| N-14 | LOW | `fx plan check` does not scan requests with no plan lot | `check/exit-check.ts` | W3 debt-kernel |
| N-35 | LOW | Readers that hide a broken project.yaml: gates.verify, loop config, budget, context config; unreadable file read as absent | `story/config.ts` | W3 debt-kernel |
| N-42 | MEDIUM | Nested `fx` inside bwrap refuses its toolchain check. Raised from LOW on 2026-12-23 (REQ-063): on Linux, a kernel story whose own tests or impacted tests start `fx` cannot go green, in a container or not. Measured in the box: `integration/story/red.test.ts` fails 13 of 13 in the agent's sandbox and in the kernel's own test command, because `bwrap` and `socat` are not owned by root in a user namespace. Such a story is built on the Mac. Projects whose tests do not start `fx` are not touched | `host/command-sandbox-own-tests.test.ts:32-35` | W3 debt-tests |

## Rows added during W3

| id | severity | defect | file:line | decision |
|---|---|---|---|---|
| C-1 | LOW | The data folder check reads mode bits only: an access list that opens a `0700` folder is not seen, and a parent folder that others can write is not judged. The database and the API socket share the hole (REQ-060, step 1) | `packages/core/src/rules/data-path.ts` | W3 debt-security |
| C-2 | LOW | A linked worktree is accepted as a source once its `.git` file is rewritten to `gitdir: <repository>/.git` (verify-pr-207 L-3). It takes an operator who lists the worktree. A story's run cannot do it, by reading: its file tools hold `.git` read-only (`engine/claude-code-run.ts:299`) and its commands may not write the worktree's `.git` (`loop/sandboxed.ts:255`) | `packages/core/src/rules/sources.ts:60` | W3 debt-security |
| C-3 | MEDIUM | The red gate drops the unsafe-type lint messages of a test file that imports a module not written yet, so a real one, with no link to that module, is seen only at green. The developer cannot correct a test file: the story stops (REQ-060/S-4, one run lost, 1.62 USD) | `packages/kernel/src/loop/red.ts` (`redLint`) | open; not in REQ-064 (once C-4 is corrected it costs a dispute, not a story) |
| C-4 | MEDIUM | At green, the factory opens a dispute by itself for a failed check in the story's test files only, not for one in a support file under `test/support` that the same red wrote. The story stops with `CHECK_OUT_OF_REACH` instead of going back to the test author (REQ-060/S-4) | `packages/kernel/src/loop/green.ts` (`lintDisputeOf`, `reachStop`) | fixed by REQ-064 (S-2) |
| C-5 | LOW | The architecture of REQ-060 still says that the server's lock is "an exclusive transaction". S-5 and the code say `BEGIN IMMEDIATE`, for a proven reason: with an exclusive one, two starts at the same moment can both be refused with no server running. Not corrected here: the gate of each of the 5 stories depends on that file (about 2 USD) | `.factory/requests/REQ-060/architecture.md:102` | with the next amend of REQ-060, if there is one |

## Other W3 work from the close-out

| id | severity | defect | file:line | decision |
|---|---|---|---|---|
| C-MUT | MEDIUM | Full mutation score 79.36 % on `a493f1cb`, under the 80 % of ADR-0014 (not blocking); 40 of 122 files under 80 %. Test-only stories. Tests added by REQ-058 (lot 3.4; the scores are not measured again yet): `story/schedule-lines.ts` (0 %), `story/schedule-format.ts` (0 %), `check/box-guard.ts` (36.5 %), `story/red-check.ts` (15.2 %). Left: `measure/pricing-probe.ts`, `measure/status-format.ts`, `story/correct.ts` (42.4 %), `story/schedule-guard.ts` (64.6 %), `story/prompts.ts`, `check/test-rules.ts`, `story/amend.ts`, `story/green.ts` (72 to 77 %) and the other files under 80 % | `packages/kernel/src/story/correct.ts` | W3 debt-tests |
| F-1 | LOW | A request.md without `## Stories` is accepted by the breakdown, architect and specs stages, then refused by the amendment that follows (demonstration request REQ-055). The planner is still paid, and since PR #191 no breakdown gate record is left, so `fx spec architect` is refused until the section is added or `fx gate breakdown` is run | `packages/kernel/src/story/planner.ts` | W3 debt-kernel |
| F-3 | LOW | No intake command, and no recorded "design not applicable" for a bug: both happen outside the kernel's records (demonstration request REQ-055) | — | W3 debt-kernel |
| F-4 | LOW | `fx` commits with the git identity of the clone and nothing checks it: a private e-mail address is found only when GitHub refuses the push, after the records cite the commits (demonstration request REQ-055) | — | W3 debt-kernel |
| S056-1 | LOW | `fx status` reports lot 2.20 as `planned`, `no-request` although its wave review `reviews/W2.md` is on `main`: `lotStatus` knows a lot only by its requests, and a close-out lot has none | `measure/status.ts:192` | W3 debt-kernel |
| V191-3 | LOW | A test report that is JSON of a wrong shape (`{"testResults": {}}`) stops `fx story red` with a raw TypeError, exit 2, in place of a stable problem; nothing is committed (verification of PR #191) | `loop/story-tests.ts` | fixed by REQ-063: S-1, then its use in `readStoryRun` by hand |
| F-41 | LOW | The diagnosis's recommendation is printed but not given to the rerun (second half of the W2 finding of PR #65) | `loop/run.ts:119` | W3 debt-kernel |
| C-LOT24 | LOW | Advisory findings of lot 2.4: `CHECKLIST_MISSING` has an empty path; kind decisions in the io layer were not checked | `loop/amend.ts:176` | W3 debt-kernel |
| C-EFFORT | n/r | The reviewer's effort trial says "then decide" and no decision is recorded | `.factory/project.yaml:24` | lot 2.20, `reviews/W2.md` |
| C-6 | LOW | The dispute that the factory opens for a fault in a support file names the first AC title of the first test file that uses it (REQ-064/S-2, as its story says). When the red added its tests to an older file, that title and its criterion are those of another story. The claim and the evidence still name the right file and line; at worst the arbitration rejects the dispute and the story stops, as before REQ-064. Proposed: prefer a title of the story itself | `packages/kernel/src/story/dispute.ts` (`disputedTest`) | with the next change of the disputes |
| C-10 | LOW | A sandboxed command's temporary folder is removed once, without retries. When a child process that outlives the command still writes in it (the compile cache of Node), the removal throws `ENOTEMPTY`: the error replaces the result of the command, `fx request check` ends with code 2 and records nothing. Seen once, on request check 2 of REQ-064 while the Mac went in and out of sleep; the race alone gives `ENOTEMPTY` 8 times of 8, and 0 of 8 with `maxRetries: 10, retryDelay: 100`. Older than REQ-064. Proposed: these two options, and a removal that fails never hides the result | `packages/kernel/src/loop/sandboxed.ts:289` (`runSandboxed`) | W3 debt-kernel |
| D-86 | LOW | The scheduler accepts an empty or shorter `steps.jsonl` without a problem, so a `git stash` or `checkout` by a person during a run could unblock a request [read, not tested]; proposed: stop the run with a problem when the file holds fewer records than at the previous read | `loop/schedule-state.ts:64` | W3 debt-kernel |
| D-87 | LOW | On macOS `sandboxProblems` checks only that `/usr/bin/sandbox-exec` exists, while Linux runs a real probe (`packages/kernel/src/engine/sandbox-paths.ts`, `gather`). The engine exits 0 with a broken sandbox despite `failIfUnavailable` (container spike of 2026-12-23, trap 1): commands fail closed, but silently. Lot 3.3 checks the sandbox before each run in the container; the macOS probe joins that lot if it stays small | `packages/kernel/src/story/sandbox.ts:88` | W3 debt-security |
| V197-3 | LOW | `--no-gate` without an actor is tested for `fx spec write` and `fx design`, not for `breakdown` and `architect`: removing `!noGate &&` on these two lines fails no test (verification of PR #197, L-3, by reading) | `packages/kernel/src/cli/commands/spec-check.ts:107,145` | W3 debt-tests |
| V197-4 | LOW | The commands the kernel suggests (`next: fx spec amend ...`, the `fx story retry` hints) and the usage texts do not mention `FX_ACTOR`: copied as printed they are refused with `ACTOR_MISSING`, whose message says what to write (verification of PR #197, L-4) | `packages/kernel/src/cli/commands/spec-check.ts` | W3 debt-kernel |
| V204-2 | LOW | An allow entry for `postgres://app:pw@localhost` also silences the same user and password on any other host, since the match ends at `@` (verification of PR #204, L-2) | `packages/kernel/src/check/secrets.ts`, `SECRET_PATTERNS` | W3 debt-security |
| V204-4 | LOW | `--staged` misses a key body added under a header that is already committed, as gitleaks does; the scan of the tree finds it. A UTF-16 file is missed in every mode (verification of PR #204, L-4) | `packages/kernel/src/check/secrets.ts` | W3 debt-security |
| V204-6 | LOW | The specs gate takes as a citation or a reason: a citation in an HTML comment or a code block, `cites: none, not even SEC-001`, and `No security item: ..........` (verification of PR #204, L-6) | `packages/kernel/src/gate/security-items.ts` | W3 debt-gates |
| V204-8 | LOW | A `pnpm audit` report that counts 1 critical advisory but lists only an excepted high one passes; made-up report, never seen from pnpm (verification of PR #204, L-8). Proposed: compare the counts with the list | `packages/kernel/src/check/audit.ts` | W3 debt-security |
| V204-9 | LOW | When `.factory` itself is a link, the raw folder behind it is used and pruned; links at `.factory/state` and `raw` are refused (verification of PR #204, L-9) | `packages/kernel/src/engine/claude-code-run.ts:248` | W3 debt-security |
| V204-11 | LOW | The command line of a test runner is split on spaces after `{files}` is replaced, so a test file named `a --config=x.test.ts` gives two arguments, the second one an option, and `$&` in a name is replaced. No shell reads the line, so `z;true.test.ts` runs nothing, and quoting the names would break them (measured 2026-12-23). The command runs in the sandbox, and who names a test file also writes its code. Proposed: give the files as arguments, not in the line | `packages/kernel/src/loop/story-tests.ts:152`, `packages/kernel/src/loop/request-check.ts:90` | W3 debt-security |
| V204-12 | LOW | Harmless texts that the database pattern reports: `${env.PGPASS!}`, `${process.env['PGPASS']}`, `${this.#password}`, and an address with `$PORT` as its port and an `@` further on, in its query. None is in the tree; an allow entry or another spelling is the way out (verification of PR #204, round 2, R2-6) | `packages/kernel/src/check/secrets.ts`, `PLACEHOLDER` | W3 debt-security |
| V204-13 | LOW | Database passwords that no pattern finds: 1 to 5 digits then `/` (`12/abcdefGH`), `$name` in a plain file, a user with a raw `@`, `?user=app&password=...`, a scheme in capitals, a whole `user:password` as the default of one expression, a default after a condition (`${pw ? pw : "..."}`), a `"` in the password, and other schemes (`mssql`, `amqp`) (verification of PR #204, round 2, R2-7) | `packages/kernel/src/check/secrets.ts`, `SECRET_PATTERNS` | W3 debt-security |
| V204-14 | LOW | The box CI rule on install files compares the last part of a path and its exact case, so a hook folder (`.pnpmfile.cjs/index.js`) and `.NPMRC` are not seen there. `fx check supply-chain` refuses both, in the CI job `secrets` (found while correcting R2-2 and R2-8, by reading only) | `packages/kernel/src/check/box-ci.ts:135-137` | W3 debt-security |
| V204-15 | LOW | `PNPM-WORKSPACE.yaml` tracked beside the good file is not seen. On a Mac a `git merge` that brings it replaces the good file on disk; a fresh clone keeps the good one (recheck of PR #204, R3-2). Proposed: refuse the name whatever its case | `packages/kernel/src/check/supply-chain.ts`, `supplyKind` | W3 debt-security |
| V204-16 | LOW | A `pnpm-workspace.yaml` in a package folder is not read by the check. It has no effect on an install at the root; an install inside that folder uses it (recheck of PR #204, R3-3) | `packages/kernel/src/check/supply-chain.ts`, `supplyKind` | W3 debt-security |
| V204-17 | LOW | `packageManager` of the root `package.json` may name an older pnpm that knows none of the install settings; by reading only, and the change is visible in the diff (recheck of PR #204, R3-4) | `packages/kernel/src/check/supply-chain.ts` | W3 debt-security |
| R061-1 | MEDIUM | A run that ends with a process still running (`AGENT_PROCESS_LEFT`), or whose container cannot be removed, is refused before it is recorded: the paid run and its cost are missing from `runs.jsonl` and from the cost caps. Specified so in REQ-028, for `direct` runs too (found while REQ-061 was built, by reading). Proposed: record the run first, then refuse, as for a lost raw file | `packages/kernel/src/engine/claude-code-run.ts`, `leftProcess` | W3 debt-kernel |
| R061-2 | MEDIUM | `runner.memory_mb` has no default: each container run needs it in `project.yaml`, else it is refused (`CONTAINER_MEMORY`). The value must come from a measure: the peak of the type check and of `pnpm test:linux` run in a container of the box, plus a margin. That needs an install of the dependencies in the box, a download the user allows (REQ-061, architecture, Risks). The only figure so far, 173 MB, comes from a run against a fake API | `packages/kernel/src/story/runner-settings.ts`; `box/MEASUREMENTS.md`, A7 | fixed with REQ-063: 4608 MB by default, measured in the box ([MEASUREMENTS.md](../../../box/MEASUREMENTS.md), A7) |
| V208-3 | LOW | The kernel keeps the leader of an ended process group in its list for the whole run. If the system gives that pid to a new group leader that also ends before the next reading, the processes left in the new group count as the run's and are killed at a limit. The pids must come round during one run (verification of PR #208, L-3; shown on the pure rule). Proposed: forget a group once a reading shows it empty | `packages/kernel/src/story/process-tree.ts:59`, `runTree` | W3 debt-security |
| V208-4 | LOW | A file of `.fx/live` whose name holds an escape sequence and a line feed is printed raw on standard error by `core live` and forges a line; the text fields are copied as they are, so an escape sequence in `step` or a token in `target` reaches `live_runs`. It takes a crafted file in the main checkout (verification of PR #208, L-4). Proposed: accept only the form of `runName` as file name, limit the text fields to printable characters, and scan them for secrets | `packages/kernel/src/engine/live-files.ts:71`; `packages/core/src/rules/boundary.ts`, `problemLine` | before an API shows live runs (lot 3.2, REQ-060) |
| V210-1 | MEDIUM | The green gate counts a test file reported as `failed` as passed when each of its tests passed: an `afterAll` that throws, or an unhandled rejection in the file. The exit code of the test command is read for 126 only. The red gate is not fooled, and the request check uses the exit code, so the fault is found later, not lost. Older than PR #210 (its verification, finding 1). Proposed: in green, a non-zero exit code of a runner that reported a story file is a failure | `packages/kernel/src/loop/story-tests.ts:151`; `packages/kernel/src/story/green.ts:34` | fixed by REQ-064 (S-1): at green, and at red for a test-only story, a file reported failed, a run that ends badly and a story test file with no result are refused |
| V210-2 | MEDIUM | The green gate never checks that each requested test file has a result: a report with no `testResults` is a valid empty one, so a runner that crashes that way is not seen when the other runner passes. In red, the same report beside a runner with a failing test is accepted. Older than PR #210 (its verification, finding 2). Proposed: require one result for each requested file | `packages/kernel/src/story/test-report.ts:38`; `packages/kernel/src/loop/green.ts:41`; `packages/kernel/src/loop/red.ts:69` | fixed by REQ-064 (S-1): each story test file needs a result, at green and at red; an impacted file with no result is refused only when a runner crashed |
| V210-3 | LOW | AC-1 of REQ-061/S-3 still says that an empty `runner` block gives no memory limit and is refused; the default is 4608 MB since REQ-063 (verification of PR #210, finding 3) | `.factory/requests/REQ-061/stories/S-3.md:73` | text only: with the next amend of REQ-061, if any |
| V213-1 | MEDIUM | An accepted SAST line stays accepted when the value behind it becomes dangerous: the key of the baseline is rule, path and text, with a count, so a change above the line that puts a parameter in its value changes nothing. Seen on a copy of the branch of REQ-062: with the shell quoting of `ruleCommand` removed, the written reason of 23 findings, `check sast` still says 0 problems (verification of PR #213, M-1). Covered by the review, and a security review of the listed paths (docs/install/going-private.md) | `packages/kernel/src/check/sast-baseline.ts:36`, `:86` | W3; possible correction: a hash of the enclosing function in the key, so that a change in it asks for the entry to be reviewed again |
| V213-2 | LOW | A Node script without a known extension (a `#!` line, no `.js` or `.ts`) is neither scanned by `check sast` nor reported as left out; the repository has none today (verification of PR #213, L-2) | `packages/kernel/src/check/sast.ts:76` | W3 |
| V213-4 | LOW | The real ports of the kernel checks of the box have no test: accepting any exit code of pnpm, or reading a killed gitleaks as code 0, breaks no test. The spec of REQ-062 says these ports are not tested (verification of PR #213, L-4) | `packages/kernel/src/loop/box-kernel.ts:245` | W3 |
| V213-5 | LOW | A scan stopped from outside (a signal to `fx check sast`, seen once with `timeout`) leaves its copy of the tracked sources in the temporary folder; the time limit of the command itself removes it (verification of PR #213, L-5) | `packages/kernel/src/loop/sast.ts:163` | W3 |

## Not re-checked

The audit could not settle 21 older rows either way: D-17, D-30, D-31, D-34, D-35, D-57, D-58, D-65, D-66, D-70, D-73, D-75, D-78, D-79, D-80, D-81, D-84, N-8, N-25, N-26, N-27. They are not decided here; the W3 planning checks each one before it takes or drops it.

## Records that cannot be repaired

Decided by the orchestrator under the user's mandate of 2026-12-22 (full autonomy on the audit's findings), not signed by the user. No gate record is written for any of them: nothing is recorded as passed that did not run.

**No request-level acceptance.** Not applicable for these 16 requests; no `acceptance` record is added. The stage was built by REQ-027 (pull request #123, merged 2026-12-15):

- built before the stage existed: REQ-015 to REQ-026, REQ-029, REQ-036 and REQ-039 (15);
- REQ-040 (1) was merged a little after it (pull request #125, the same day) and ran neither the request check nor the acceptance gate.

**Merged on a failed or missing request check.**

| request | what the records say | what did run |
|---|---|---|
| REQ-022 (#73) | last `request_checked` is `fail` (`mutation-dry-run`), a defect of the check's own worktree fixed later by REQ-023/S-1 | CI "Lint, typecheck, test" passed on the merged head |
| REQ-027 (#123) | last `request_checked` is `fail` (unit tests REQ-017/S-4/AC-2 and REQ-019/S-6/AC-2, equivalent mutants pinned by line), and the request-level acceptance ends on `fail` | CI "Lint, typecheck, test" and the secret scan passed on the merged head |
| REQ-040 (#125, merged as `1cd10136`) | no `request_checked` record | CI "Lint, typecheck, test" and the secret scan passed on the merged head |

The `pr_opened` records of REQ-022, 027, 036, 037, 039 and 040 were added on 2026-12-22, after the merges; each carries a `late_correction` field that says so.
