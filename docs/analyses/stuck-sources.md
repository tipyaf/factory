# Sources on stuck detection and record gaps

- Data as of `origin/main` commit `350aa77` (2026-12-12), verified with `git rev-parse --short origin/main`. Every `file:line` below was read at that commit; quotes are verbatim, at most 25 words.
- Sources read: `docs/design/*.md` (05-execution.md and 06-measurement.md first), `docs/decisions/*.md`, and the lot 2.5 row of `docs/bootstrap/03-waves.md` (the task's three source groups).
- Purpose: lot 2.5 will build stuck detection and record gaps ([03-waves.md](../bootstrap/03-waves.md) line 81). This document collects what the sources already fix about detecting a stuck story or request (attempt counts, durations, thresholds), what happens then (pause, question, escalation to the human), and what the run and step records must hold (error reason, actor, discard reason, verify steps). No design, no recommendation. The measured numbers live in [stuck-detection-data.md](stuck-detection-data.md); this document does not repeat them.

## The table

| Source file:line | Quoted statement | Topic |
|---|---|---|
| [02-agents.md:126](../design/02-agents.md) | "the run is flagged **stuck** when the same failing test set persists over N iterations without diff progress" | detection |
| [05-execution.md:31](../design/05-execution.md) | "Test failure in build \| Dev loop continues (no budget), stuck detection applies" | detection |
| [ADR-0042:11](../decisions/ADR-0042-failure-and-retry-policy.md) | "Story tests failing during build \| Dev loop continues; stuck detection applies (design section 02)" | detection |
| [ADR-0028:7](../decisions/ADR-0028-alert-thresholds-from-history.md) | "Threshold = **deviation from the recent median** of the same agent, same stage and same request type" | detection (thresholds) |
| [ADR-0028:12](../decisions/ADR-0028-alert-thresholds-from-history.md) | "Computed **by script** from logs, never by an LLM." | detection (thresholds) |
| [14-open-decisions.md:9](../design/14-open-decisions.md) | "Stuck detection thresholds for the dev loop \| Calibrated from wave-1 data" | other (open decision) |
| [03-waves.md:81](../bootstrap/03-waves.md) | "thresholds per step from W1 and lot 2.0 data" | other (lot 2.5 plan) |
| [02-agents.md:126](../design/02-agents.md) | "Stuck → one fresh-context retry with a summary → verifier diagnosis → story stopped with a 'stuck' defect and the diagnosis; a human decides." | action, human role |
| [02-agents.md:9](../design/02-agents.md) | "(1) one retry in a fresh context with the failure summary; (2) independent verifier diagnosis; (3) story stopped with a named defect, question to the inbox" | action |
| [ADR-0066:8](../decisions/ADR-0066-configurable-cost-caps.md) | "a stuck story or a loop of retries could cost far more before a human looks" | action, human role |
| [ADR-0067:23](../decisions/ADR-0067-kernel-hotfix-lane.md) | "A story stops with a defect record (`stuck`, `review_red_failed`, `review_failed`, a refused dispute ruling…) and the cause is the kernel" | action (hotfix lane trigger) |
| [06-measurement.md:4](../design/06-measurement.md) | "One **run record** per agent execution, written by the Runner" | records |
| [06-measurement.md:5](../design/06-measurement.md) | "identifiers: request, Epic, story, stage, agent, run, attempt" | records |
| [06-measurement.md:9](../design/06-measurement.md) | "iterations, retries" | records |
| [13-data-model.md:25](../design/13-data-model.md) | "Defect (id, work_item_id, kind contradiction\|missing\|stuck\|test_defect\|infra, details, resolved_by)" | records |
| [00-vision-glossary.md:33](../design/00-vision-glossary.md) | "Defect \| A named reason why a story stopped (contradiction, missing information, stuck loop…)." | records, action |
| [ADR-0062:12](../decisions/ADR-0062-state-records-committed-with-landing.md) | "When a story lands, the kernel commits the state records on the request's **integration branch**, right after the landing merge" | records |
| [ADR-0062:14](../decisions/ADR-0062-state-records-committed-with-landing.md) | "Records are append-only, so its files are always a superset of any committed copy" | records |
| [ADR-0067:30](../decisions/ADR-0067-kernel-hotfix-lane.md) | "`fx story retry <target> --reason \"<text>\" --cause kernel`, the reason naming the hotfix request and PR" | records (retry reason and cause) |
| [ADR-0067:31](../decisions/ADR-0067-kernel-hotfix-lane.md) | "It is recorded as an exception: the PR's title and body name ADR-0067 rule 9 and the defect" | records (hand fix) |

## Contradictions and gaps between sources

1. **The stuck thresholds are deliberately unfixed.** [02-agents.md:126](../design/02-agents.md) leaves the iteration count undefined ("over N iterations"); [14-open-decisions.md:9](../design/14-open-decisions.md) lists "Stuck detection thresholds for the dev loop" as an open decision "Calibrated from wave-1 data"; [ADR-0028:7](../decisions/ADR-0028-alert-thresholds-from-history.md) and [:15](../decisions/ADR-0028-alert-thresholds-from-history.md) fix the method (deviation from the recent median, no hand-tuned thresholds) without values; the lot 2.5 row ([03-waves.md:81](../bootstrap/03-waves.md)) says "thresholds per step from W1 and lot 2.0 data". Consistent: the values are the open point lot 2.5 fills (the measured candidates are in [stuck-detection-data.md](stuck-detection-data.md)).
2. **The run record spec holds no error reason.** [06-measurement.md:4-11](../design/06-measurement.md) lists what a run record holds (identifiers, model/provider/tier/fallback, tokens and weighted cost, context sizes, files read and re-read, iterations and retries, time breakdown, versions) — no error-reason field. The lot 2.5 row adds "the error reason of a failed run in `runs.jsonl`". A spec gap lot 2.5 fills, not a contradiction.
3. **Verify-step records are unspecified.** No design doc or ADR in scope states what a `verify` run (the gate layer-3 verifier, [03-gates-questions.md:8](../design/03-gates-questions.md)) must hold beyond the generic run-record spec of [06-measurement.md:4-11](../design/06-measurement.md); the lot 2.5 row adds "`verify` step records".
4. **Discard reasons and record actors are unspecified.** No design doc or ADR in scope fixes a discard-reason record, nor an actor field for a record beyond the "agent" identifier of [06-measurement.md:5](../design/06-measurement.md); the lot 2.5 row adds "the reason of a discard; the actor of a record".
5. **`fx check debt` and test-only stories.** Only the lot 2.5 row ([03-waves.md:81](../bootstrap/03-waves.md)) mentions "`fx check debt` says a test-only story had no review"; no design doc or ADR in scope fixes what `fx check debt` says about a `kind: tests` story.
6. **Consistent — the stuck action ladder.** [02-agents.md:126](../design/02-agents.md) (retry in a fresh context, then verifier diagnosis, then the story stops with a 'stuck' defect and a human decides) matches the escalation ladder of [02-agents.md:9](../design/02-agents.md), the failure policy of [ADR-0042:11](../decisions/ADR-0042-failure-and-retry-policy.md) (the dev loop continues, stuck detection applies) and the hotfix-lane trigger of [ADR-0067:23](../decisions/ADR-0067-kernel-hotfix-lane.md) (a story stops with a defect record, `stuck` first named). No contradiction.

## Appendix — commands

Run in the worktree at `origin/main` `350aa77` (read-only; every line number above comes from these reads):

```bash
git rev-parse --short origin/main                     # 350aa77
sed -n '126p' docs/design/02-agents.md                # the stuck loop control
sed -n '9p' docs/design/02-agents.md                  # the escalation ladder
sed -n '31p' docs/design/05-execution.md              # the failure policy table row
sed -n '4,11p' docs/design/06-measurement.md          # the run record spec
sed -n '25p' docs/design/13-data-model.md             # the Defect entity
sed -n '9p' docs/design/14-open-decisions.md          # the open decision on stuck thresholds
grep -n "Threshold\|Computed\|No hand-tuned\|never stops" docs/decisions/ADR-0028-alert-thresholds-from-history.md
grep -n "Trigger\|reason naming\|recorded as an exception" docs/decisions/ADR-0067-kernel-hotfix-lane.md
grep -n "commits the state records\|append-only" docs/decisions/ADR-0062-state-records-committed-with-landing.md
sed -n '81p' docs/bootstrap/03-waves.md               # the lot 2.5 row
```
