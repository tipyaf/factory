# Scope analysis of lot 2.6 (request gates and the acceptance stage)

- Data as of `origin/main` commit `d9e826f` (2026-12-14). Every `file:line` below was read at that commit; every record figure comes from `.factory/state/*.jsonl` of that commit (`jq` over `steps.jsonl` and `gates.jsonl`). Specs of lot 2.6: [REQ-027](../../.factory/requests/REQ-027/request.md).
- Purpose: lot 2.6's row ([03-waves.md](../bootstrap/03-waves.md) line 82) names three things in one line: gates on a request target, `checklists/<stage>.yaml` per request, and an attributed failure sent to one fix round. This document reads what the kernel does for each today, lists the candidate stories with why each is needed, and says what stays out. The code map of every place that assumes a story target is [request-target-map.md](request-target-map.md) (read at `8a76e8d`; the rows below re-checked at `d9e826f`); the design sources are [acceptance-sources.md](acceptance-sources.md). This document repeats neither.
- The request ID is REQ-027: REQ-026 was taken by the agent sandbox hotfix.

## What the sources fix

- The acceptance stage is per request, run by scripts: full suite once on the integration branch, E2E journeys, UI acceptance checks, mutation testing (non-blocking), then spec promotion ([01-pipeline.md:53](../design/01-pipeline.md), [09-testing-acceptance.md:19-24](../design/09-testing-acceptance.md), [ADR-0016:11-14](../decisions/ADR-0016-pr-and-full-suite-per-request.md)). Its gate contract: "Full suite green, E2E journeys green, UI acceptance checks green, spec promotion written" ([03-gates-questions.md:20](../design/03-gates-questions.md)).
- "A failure is assigned to the stories whose files are involved; each gets **one** fix round, then the suite runs again" ([ADR-0016:13](../decisions/ADR-0016-pr-and-full-suite-per-request.md)); the developer fixes it, "executed and attributed to stories by scripts" ([ADR-0039:8](../decisions/ADR-0039-no-acceptance-agent.md)).
- A gate checklist is "written by the producing agent" and the gate script owns its item list ([02-spec-format.md](../bootstrap/02-spec-format.md), "Gate checklist"); the layout already names `checklists/<stage>.yaml` for request gates "(from W2)". The acceptance stage's producer is a script ([acceptance-sources.md](acceptance-sources.md) gap 2): lot 2.6 follows what the `build` stage does, where the landing writes the checklist from its own checks ([story/land.ts:92-98](../../packages/kernel/src/story/land.ts), [loop/land.ts:51-76](../../packages/kernel/src/loop/land.ts)).
- Changing a validated artifact invalidates every downstream gate ([03-gates-questions.md:10](../design/03-gates-questions.md)); the kernel does it with the upstream fingerprints of the gate record ([gate/fingerprint.ts:26-37](../../packages/kernel/src/gate/fingerprint.ts), [:61-69](../../packages/kernel/src/gate/fingerprint.ts)).

## What the kernel does today

| # | Area | Today (`d9e826f`) |
|---|---|---|
| a | Gate target | One regex, `TARGET = /^REQ-\d{3,}\/S-[1-9]\d*$/` ([gate/checklist.ts:6](../../packages/kernel/src/gate/checklist.ts)), validates the checklist `target` ([:107-108](../../packages/kernel/src/gate/checklist.ts)) and every `fx gate` argument ([cli/commands/gate.ts:76](../../packages/kernel/src/cli/commands/gate.ts), [:189](../../packages/kernel/src/cli/commands/gate.ts)). `fx gate acceptance REQ-010` exits 2 twice over: unknown stage, invalid target. |
| b | Stages | `STAGES = ["specs", "build"]` ([gate/required-items.ts:2](../../packages/kernel/src/gate/required-items.ts)), each with its required items ([:6-9](../../packages/kernel/src/gate/required-items.ts)) and semantic items ([:12-15](../../packages/kernel/src/gate/required-items.ts)). `fx gate status` prints one line per stage of `STAGES` ([cli/commands/gate.ts:51-54](../../packages/kernel/src/cli/commands/gate.ts)). |
| c | Gate run | `runGate` splits the target into request and story ([gate/run.ts:83](../../packages/kernel/src/gate/run.ts)), reads `checklists/<stage>-<story>.yaml` ([:85](../../packages/kernel/src/gate/run.ts)), the story file ([:86](../../packages/kernel/src/gate/run.ts), [:111-112](../../packages/kernel/src/gate/run.ts)), requires the earlier stages' passing records ([:42-54](../../packages/kernel/src/gate/run.ts)) and fingerprints `request.md`, the story, its `depends_on`, its rules and the checklist's anchors ([:117-131](../../packages/kernel/src/gate/run.ts), [gate/fingerprint.ts:27-37](../../packages/kernel/src/gate/fingerprint.ts)). `gateStatus` loops over `STAGES` ([:138-151](../../packages/kernel/src/gate/run.ts)). |
| d | Request check | `checkRequest` ([loop/request-check.ts:172-213](../../packages/kernel/src/loop/request-check.ts)) refuses unless every story has a `landed` record ([story/request.ts:75-78](../../packages/kernel/src/story/request.ts)), checks out the integration tip, installs, runs the components' unit and integration tests, the profile's test checks, rules and request checks and the AC ↔ test coverage ([:185-201](../../packages/kernel/src/loop/request-check.ts)), attributes the failing tests to stories by the AC ID their titles start with ([story/request.ts:36-48](../../packages/kernel/src/story/request.ts)) and appends one `request_checked` step record `{ target: <REQ-nnn>, head, result, checks, attributed?, unattributed? }` ([story/request.ts:59-72](../../packages/kernel/src/story/request.ts)). It writes no checklist and no gate record. |
| e | Request PR | `fx request pr` opens the PR when the last `request_checked` record of the request passed at the integration tip ([story/pr-body.ts:81-93](../../packages/kernel/src/story/pr-body.ts), [loop/request-pr.ts:46-48](../../packages/kernel/src/loop/request-pr.ts)). Nothing invalidates that record when `request.md` or a story spec changes after the check. |
| f | Fix round | A fix round exists for review findings only: `fixFindings` reads the `fix` findings of the story's latest `review` record ([story/fix.ts:9-14](../../packages/kernel/src/story/fix.ts)); `fixStep` runs the test author then the developer in the story's worktree ([loop/fix.ts:134-184](../../packages/kernel/src/loop/fix.ts)); a story's commits must follow the red, green, review order ([story/land.ts:36-85](../../packages/kernel/src/story/land.ts)). A landed story's worktree is removed ([loop/land.ts:142](../../packages/kernel/src/loop/land.ts)); its branch is merged into the integration branch with a `land(<target>)` commit ([loop/land.ts:78-89](../../packages/kernel/src/loop/land.ts)). REQ-022 left "the fix round of a story named by a failed request check" to this lot ([REQ-022 request.md](../../.factory/requests/REQ-022/request.md), Out of scope). |
| g | Records | 5 `request_checked` records on `main` (REQ-022 once `fail`, on the factory's `mutation-dry-run` request check, no failing test; REQ-023 twice and REQ-024 twice `pass`); none has an `attributed` or `unattributed` key, so no failing test has ever been attributed on a real request; 0 gate records of a request target among the 309 gate records; 2 `pr_opened`. The attribution and the fix round on a test failure are therefore proved by fixtures only. |

## Candidates

| # | Candidate story | Why it is needed | Files | Kind |
|---|---|---|---|---|
| c1 | The `acceptance` stage and its gate on a request target: the checklist accepts a request `target` and the stage's required items; `runGate` reads `checklists/acceptance.yaml`, skips the story-only reads and fingerprints `request.md` and every story file | Rows a, b, c: nothing else in lot 2.6 can be recorded or read without it; the fingerprints are what makes a stale acceptance visible | `gate/checklist.ts`, `gate/required-items.ts`, `gate/run.ts`, `gate/fingerprint.ts` | code |
| c2 | `fx gate acceptance`, `status` and `override` take a request target | Row a: the same stage needs a command to re-run it, to read it, and the escape hatch every gate has (ADR-0052); without the override a failed acceptance on a flaky environment blocks the PR with no recourse but editing the records | `cli/commands/gate.ts` | code |
| c3 | `fx request check` writes `checklists/acceptance.yaml` from its checks and appends the `acceptance` gate record | Row d: the full suite result must become the stage's checklist and record, as the landing does for `build`; today the result is a step record nothing downstream fingerprints | `story/request.ts`, `loop/request-check.ts`, `cli/commands/request.ts` | code |
| c4 | `fx request pr` requires a valid passing `acceptance` gate | Row e: it is what makes the stage a gate; a spec amended after the check, or a check overridden by hand, then shows in the PR decision | `story/pr-body.ts`, `loop/request-pr.ts` | code |
| c5 | One fix round of a story named by a failed request check | Row f and the row's third clause; ADR-0016:13. The developer fixes the story's failing tests on a branch cut from the integration tip, and the fix lands on the integration branch | `story/acceptance-fix.ts` (new), `loop/acceptance-fix.ts` (new), `story/steps.ts`, `cli/commands/request.ts` | code |
| c6 | `fx request accept`: check, one fix round per attributed story, check again | "then the suite runs again" (ADR-0016:13); it is the stage as a command, and the first thing the scheduler of lot 2.11 will call | `loop/accept.ts` (new), `cli/commands/request.ts` | code |

Rejected or moved:

- **A request-level `specs` gate** (spec writer, `request.md` as the gated file, specs gates stale when `request.md` changes): lot 2.7's row. Lot 2.6's gate code takes a request target for `acceptance` only, so lot 2.7 adds a stage to it ([request-target-map.md](request-target-map.md) Q3).
- **E2E journeys, UI acceptance checks, spec promotion** (the other items of [03-gates-questions.md:20](../design/03-gates-questions.md)): no E2E runner, no mockup (W4) and no spec writer (lot 2.7) exist; the stage's items are what `fx request check` already measures. Mutation testing stays a profile request check ([ADR-0014:14](../decisions/ADR-0014-mutation-testing-per-request.md): non-blocking).
- **Request-level AC IDs, review findings and test titles** ([request-target-map.md](request-target-map.md), the AC-ID rows): nothing in lot 2.6 creates a request-level AC.
- **The wording of prompts, commit subjects, branch names for a request target**: a fix round is always about a story.
- **A request-level `build` gate**: the stories' `build` gates already exist and are invalidated by an amendment ([loop/amend.ts](../../packages/kernel/src/loop/amend.ts)); requiring them valid again for acceptance would block every amended request, so the stage's `stories-landed` item reads the `landed` records, as `fx request check` does.

## Cost and size

Six code stories, within ADR-0056's three to eight. A code story costs 2.40 USD (lot 2.0b) to 3.30 USD (REQ-015) to build, a specs gate about 0.28 USD ([03-waves.md](../bootstrap/03-waves.md) W2 estimate): about 14.4 USD of builds and 1.7 USD of gates for six, against the row's 12.0 + 1.4 for "~5". The row's estimate counted five; the sixth (c2) is the one the row leaves implicit. REQ-027 holds the 40 USD request cap with room; S-5 is the story the estimate is least sure of (a new agent loop on a landed story, no real record to calibrate on: row g).

## Security checklist ([ADR-0068](../decisions/ADR-0068-security-baseline.md), [security-checklist-w3-w5.md](security-checklist-w3-w5.md))

ADR-0068's items apply from W3; lot 2.6 is W2, so it lists none as its own. Two concern it:

- **SEC-089** (the engine's OS sandbox on every agent run, REQ-026): S-5's fix round runs the developer through `runAgent` like every agent; it adds no agent call path of its own and its tests use the fake `claude`. Nothing to add; the hotfix covers it.
- **SEC-013** (`fx request pr` scans the PR title and body before posting): lot 3.0's. S-4 changes the PR decision, not the body.

## Appendix — commands

Run in the worktree at `d9e826f`:

```bash
jq -c 'select(.step=="request_checked") | {at,target,result,head,attributed,unattributed}' .factory/state/steps.jsonl   # row g: 5 records
jq -r 'select(.step=="pr_opened") | .target' .factory/state/steps.jsonl                                              # REQ-023 REQ-024
jq -r 'select(.target|test("^REQ-[0-9]+$")) | .stage' .factory/state/gates.jsonl | sort | uniq -c                    # none
grep -c . .factory/state/gates.jsonl                                                                                 # 309
```
