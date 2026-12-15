# 04 — User needs and proposals backlog

Input for future specs and stories of the factory itself. Each entry here becomes a request (or part of one) when its wave comes; it then links the request and is marked `specified`.

- **User needs (UN-n)**: what the user asked for, kept or rejected, from their own experience of W0–W2. They are requirements.
- **Proposals (P-n)**: suggestions from the orchestrator, drawn from what happened during W0–W2. They are **not** decided: each is discussed with the user before any spec.

Status values: `to specify`, `specified (REQ-nnn)`, `rejected (date, reason)`.

## User needs

Stated by the user on 2026-12-15, after W2 lots 2.0–2.4.

| Id | Need | Keep / fix | Wave hint | Status |
|---|---|---|---|---|
| UN-1 | **Autonomy.** The factory works on its own and asks the user only for decisions that are theirs (autonomy ladder, [01](01-autonomy-ladder.md)). | Keep | all | to specify |
| UN-2 | **Self-correction.** Errors are detected and fixed with little or no human help (verifier verdicts reworked, CI failures diagnosed, stuck runs restarted). | Keep | all | to specify |
| UN-3 | **Live visibility.** A board shows what is being done, live, also on a phone. Today it is an external script and a scheduled task; it must become a factory feature. | Keep | W4 | to specify |
| UN-4 | **Quality.** Independent verification, gates and tests stay; no speed gain at the cost of quality. | Keep | all | to specify |
| UN-5 | **No forgotten errors.** Some errors were noticed then dropped. Every detected error must be tracked until it is closed with evidence. | Fix | W3 | to specify |
| UN-6 | **Speed and lean output.** W2 was slow and produced many files for little result. Produce only what serves a decision (lean mode, 2026-12-15). | Fix | all | to specify |
| UN-7 | **Several agents, local or cloud, aware of each other.** A local agent that knows what the orchestrator does and the reverse (the coordination log worked). The factory must delegate tasks to several agents, local or cloud. | Keep, extend | W6 | to specify |
| UN-8 | **Several providers, local or cloud.** Choose per task which model, which agent, local or cloud ([ADR-0004](../decisions/ADR-0004-multi-provider-runner.md), [ADR-0026](../decisions/ADR-0026-provider-fallback.md), [ADR-0063](../decisions/ADR-0063-model-and-effort-per-agent.md)). | Add | W6 | to specify |
| UN-9 | **Lifecycle of generated files.** The factory cleans up the functional files it generates (analyses, handoffs, reports, logs) so that useless files do not pile up. | Add | W3 | to specify |
| UN-10 | **Cleanup of sessions and worktrees.** The factory removes finished sessions and worktrees on its own, without losing work, to keep storage under control. | Add | W3 | to specify |
| UN-11 | **Usage limits.** The factory alerts on usage limits and plans work around them. Limits may exist or not, depending on the provider and plan. | Add | W3 | to specify |
| UN-12 | **Cleanup of coordination files.** Coordination logs grow without end; the factory must keep them short (archive what is closed, keep what is open). | Add | W3 | to specify |
| UN-13 | **Several Git hosting services.** GitHub today; the factory must also work with Azure DevOps, GitLab and any other Git hosting service (PRs, CI, checks, merge). | Add | W6 | to specify |
| UN-14 | **Adjustable autonomy.** A general setting per stage, and an override per story, from fully human-dependent to fully autonomous (range sliders in the UI). Reference to study: https://github.com/sco34/ai-framework, which the user wants matched. Extends the autonomy ladder ([01](01-autonomy-ladder.md)). | Add | W4 | to specify |

## Proposals (to discuss, not decided)

From the orchestrator, 2026-12-15. Each line says the evidence from W0–W2 behind it.

| Id | Proposal | Evidence | Serves |
|---|---|---|---|
| P-1 | **Error ledger in the kernel.** Every failure signal (CI red, verifier finding, alert line, failed run) opens an entry with an owner; an entry closes only with evidence (commit, run, record). A daily check lists the open ones. | FIX items and CI failures were found again later instead of being followed; an orphaned CI rerun loop ran unnoticed and spammed the user. | UN-5 |
| P-2 | **Every generated file declares its consumer and its expiry.** A front-matter field names the decision or stage that reads it and a retention rule; a pruner removes or archives expired files. A file with no consumer is not written. | 19 of 40 analyses had no reader left (removed in lean mode, PR #113). | UN-6, UN-9 |
| P-3 | **Piloting cost as a first-class metric.** Measure orchestration cost (sessions that steer) next to kernel cost per lot, with a budget and an alert when steering costs more than building. | W2 so far: 292 USD of steering vs 193 USD of kernel runs. | UN-6 |
| P-4 | **Structured, event-filtered coordination.** Replace the free-text coordination log with append-only JSON lines written atomically, and let each agent subscribe only to actionable events (landed, failed, blocked, PR, alert). | The markdown log was rewritten in place by a session (race risk with parallel writers); unfiltered events woke the orchestrator on every red/green step. | UN-6, UN-7 |
| P-5 | **CI resilience owned by the factory.** Detect runner shortage (job cancelled with zero steps), rerun only cancelled jobs with a cap, never rerun a superseded head, and report once. Study a dedicated macOS runner; on a public repository a self-hosted runner needs strict isolation from fork pull requests. | GitHub macOS arm64 shortage cancelled many runs; a hand-made rerun loop went past GitHub's attempt cap. | UN-2, UN-5 |
| P-6 | **Merge queue in the factory.** Merge the longest-waiting validated PR first, and union-merge append-only state records automatically. | Merging in the wrong order restarted one PR's CI three times; state union merges were done by hand. | UN-1, UN-6 |
| P-7 | **Deterministic checks before LLM verifiers.** Wherever a check can be mechanical (gates valid, spec check, records prefix), a script decides; LLM verifiers stay for builds, security and ADRs. | A script now replaces the Opus verifier on ordinary specs PRs (`specs-pr-check`). | UN-4, UN-6 |
| P-8 | **Model routing by evidence.** Record quality and cost per agent, model and effort, and route each task to the cheapest setting that keeps quality; fall back to another provider when a limit is hit. | Model and effort were chosen by hand for each session. | UN-8, UN-11 |
| P-9 | **Context management without the human.** Every agent, the orchestrator included, compacts or hands off on its own; today only the user can run a compact in the orchestrator. | The context guard (ADR-0069) and REQ-035 cover kernel agents; the orchestrator still needs the user. | UN-1 |
| P-10 | **Toolchain self-check.** `fx` checks its runtime (Node version, sandbox, binaries) at start and fails with one clear message. | Build sessions hit Node 20 instead of 26 and lost time. | UN-2, UN-6 |
| P-11 | **Explicit concurrency in one checkout.** Parallel requests share the main checkout; the scheduler (lot 2.11) should own a lock and the overlap prediction of ADR-0024, instead of each session judging it. | Three builds ran in parallel on a manual safety analysis. | UN-7 |
| P-12 | **One generated retrospective per wave.** Built from records and the error ledger by a script, then read by the user; it replaces per-lot findings. | The W1 retro was the most useful document; per-lot findings duplicated the log. | UN-6 |
| P-13 | **Usage-aware scheduling.** Read the remaining quota when the provider exposes it, alert at thresholds, keep urgent work running and defer the rest; with no limit, run at full parallelism. | Work had to be handed over by hand near the 5-hour limit. | UN-11 |
| P-14 | **Rotate the coordination log, segment the state records.** The coordination log keeps only open items and the last days; closed entries move to a dated archive that nobody reads by default, plus a one-paragraph summary. Kernel state records are audit data and are never deleted, but they are split by wave so that tools and agents read only the current segment. | After 3 days the coordination log holds 1,241 lines (635 KB, about 160k tokens) and its rule says to read it whole before each task; `.factory/state/steps.jsonl` is 4.1 MB. | UN-6, UN-12 |
| P-15 | **Gate canaries.** A harness runs every real gate on good and bad fixtures and reads the real exit code, extending `scripts/secret-guard-canaries.sh`. | ai-framework: an audit found three gates inoperative on every story while the old harness stayed green (`_meta/test_framework_rules.sh`). Ours exist only for the secret guard. | UN-4, UN-14 |
| P-16 | **Breaking-change migrations.** Every breaking change of a config or format ships an idempotent migration (`[CHANGE]`/`[SKIP]`/`[FAIL]`, project files only); one upgrade command replays them in order. | ai-framework `rules/breaking_changes.md`. Ours: the validator rejects any `format` other than 1 and no migration exists, while the per-story `autonomy:` key of UN-14 needs `format: 2`. | UN-1, UN-14 |
| P-17 | **Bounded retries with a progress measure.** Each retry is a fresh session; stop when the failure count stops falling or the same failure returns; a guard fails the pass if a test was weakened. | ai-framework `scripts/fix_loop.py`. Ours: `max_green_runs: 2` is a fixed number (ADR-0042). | UN-2 |
| P-18 | **Every bug proven in review has a test.** A committed red test, or an explicit "not reproduced", checked by a script. | ai-framework `scripts/check_review_tests.py`. Ours: a fix round already needs a new red test naming its criterion; the "not reproduced" outcome is unchecked. | UN-4, UN-5 |
| P-19 | **Stale-lock sweep with proof of death.** A lock records pid, host and session; only a holder proven dead is cleared, by a move-reread-delete procedure. | ai-framework `scripts/stale_locks.py`, `scripts/build_lock.py`. Ours: no lock exists yet. | UN-2 |
| P-20 | **Precomputed stage context.** A script checks the test environment before RED and lists fixtures, instead of each agent exploring. | ai-framework `scripts/stage_context.py`: three builds died on an unchecked Docker. Extends P-10. | UN-2, UN-6 |
| P-21 | **Decision log injected by scope.** A short decision table; a prompt receives only the lines that name its layer or files; no agent writes it. | ai-framework `LESSONS.md` model. Risk: duplicates the ADRs. | UN-6 |
| P-22 | **Executable rules for classic failure classes.** Silent `catch` returning empty, mocks in integration tests, test/code ratio, as stack-profile rules. | ai-framework `scripts/check_silent_catch.py`, `scan_for_fakes.py`, `check_test_budget.py`. Ours: the mechanism exists (ADR-0022, `packages/rules`). | UN-4 |
| P-23 | **Per-read git memo.** A repeated read-only git command is answered once; any write clears the memo. | ai-framework `scripts/once.py`: 430 git processes per UI view before. | UN-3 |
| P-24 | **Local-first rules.** Never move a checked-out branch with `update-ref`; refuse to start when the checkout is behind. | ai-framework `rules/local_first.md`. | UN-2 |
| P-25 | **Per-run friction findings.** Three findings per run, each a number against a limit, with the evidence. | ai-framework `scripts/friction.py`. Overlaps P-3 and P-12. | UN-6 |
| P-26 | **Small upstream fix judged by a script.** A build may fix a small bug in another story's code if a script accepts it. | ai-framework `scripts/check_upstream_fix.py`. Conflicts with ADR-0017 and the scope check. | UN-1 |

P-15 to P-26 come from the study of ai-framework ([autonomy-settings-study](../analyses/autonomy-settings-study.md)), 2026-12-15.

## User answers on the proposals (2026-12-15)

| Id | Answer | Conditions and additions |
|---|---|---|
| P-1 | Agreed | The ledger must show which model or agent makes many errors; the factory alerts on its own, names the faulty model or agent and proposes a replacement. |
| P-2 | Agreed | — |
| P-3 | Agreed, not convinced | Test it; decide from use. |
| P-4 | Agreed | Each agent receives only its events, under a super-orchestrator that steers the whole. |
| P-5 | Agreed | Not tied to GitHub: see UN-13. |
| P-6 | Agreed, to deepen | A faulty PR must never block the others (a broken-down train must not stop all traffic): skip or park it, keep merging the rest. But a PR that depends on the parked one (code, stories or state) must not merge either: the queue tracks dependencies and parks the dependents with it. |
| P-7 | Agreed | Mechanical checks first: cheaper and strict. When a mechanical check keeps blocking, an LLM arbitrates after a set point. |
| P-8 | Agreed, to deepen | No loss of quality. Each task gets its own model and effort; who decides (an orchestrator, or a mechanical score) is to be studied. |
| P-9 | Agreed, essential | With many agents at once, context management must be automatic; the human may step in but is never required. |
| P-10 | Agreed | — |
| P-11 | Left to the orchestrator | Do it only if it is needed and gives better results; test it in practice. |
| P-12 | Agreed, adapt | One retro per wave, or per part of a wave when the wave is large. |
| P-13 | Agreed | Define how the factory knows whether limits exist (provider, plan, account) before planning around them. |
| P-15 | Later (first after lot 2.11) | One small kernel request: extend `scripts/secret-guard-canaries.sh` to every gate. Lean mode makes only blockers immediate; this one is not yet, but mechanical checks now replace LLM verifiers (P-7). |
| P-16 | Now, within W4 specs | Mandatory input of the W4 autonomy specs (same request as UN-14), not a lot of its own. No W4 spec without it. |
| P-17 | Later | Needs run data first (P-12, P-3) to set thresholds. |
| P-18 | Later | Whoever specs it checks `loop/fix.ts` for the "not reproduced" outcome; the red-test rule already exists. |
| P-19 | Later, with P-11 | Folded into the P-11 decision at lot 2.11, when the scheduler adds locks. No lock exists today, so nothing to sweep. |
| P-20 | Now, folded into P-10 | Verify the environment before RED; Node 20 vs 26 incident. |
| P-21 | Later | Read ADR-0070 first: risk of duplicating the ADRs. |
| P-22 | Later | Add the failure classes as rules when each stack profile is written (mechanism exists, ADR-0022). |
| P-23 | Rejected | Optimisation of their UI, no measurement on our side. Reopen only if the board is measured slow. |
| P-24 | Later, with P-11 | Folded into the P-11 decision at lot 2.11. |
| P-25 | Rejected | Duplicates P-3 (not convinced) and P-12 (retro per wave); its numbers can become retro inputs. |
| P-26 | Rejected | Contradicts ADR-0017 and the scope check, and opens a hole in the ADR-0068 floors. |

P-15 to P-26: the user validated the triage 2026-12-15; the orchestrator agrees; P-15 first after lot 2.11, P-16 within the W4 specs.
