# Story loop map

- Data as of `f99e956` (`origin/main`, 2026-12-12)
- Source: read-only reading of `packages/kernel/src/loop/*.ts` and `packages/kernel/src/story/*.ts`. File paths below are relative to `packages/kernel/src/`. Every arrow cites `file:line`.
- Purpose: the raw map the W2 scheduler design draws on ([03-waves.md](../bootstrap/03-waves.md), W2: "a file-based scheduler that chains stages and serializes predicted overlaps"). Not a design; no recommendation.
- Scope: `fx story run` ([loop/run.ts:67-100](../../packages/kernel/src/loop/run.ts), `runStory`) and the step functions it calls. The single-step commands call the same functions ([cli/commands/story.ts:27-30](../../packages/kernel/src/cli/commands/story.ts): start → `startStory`, red → `redStep`, green → `greenStep`, land → `landStep`).

## How the run flows

`fx story run` reads the state records and guards in order: already `landed` → done ([loop/run.ts:70](../../packages/kernel/src/loop/run.ts)); `paused` by the usage limit until a time still ahead → `STORY_PAUSED` ([loop/run.ts:71-72](../../packages/kernel/src/loop/run.ts), [story/run.ts:53-56](../../packages/kernel/src/story/run.ts)); an open defect → `DEFECT_OPEN` ([loop/run.ts:73-74](../../packages/kernel/src/loop/run.ts), [story/run.ts:24-36](../../packages/kernel/src/story/run.ts)); then it starts the story ([loop/run.ts:76](../../packages/kernel/src/loop/run.ts)) and walks the steps that are still needed, in order: **red**, **green**, **review**, **fix**, **land** ([loop/run.ts:79-86](../../packages/kernel/src/loop/run.ts)). Before **green** and the **fix** round, an open dispute goes to the arbitration first ([loop/run.ts:51-64](../../packages/kernel/src/loop/run.ts), `DISPUTED_STEPS` at [loop/run.ts:24](../../packages/kernel/src/loop/run.ts)); a step that answers `DISPUTE_OPEN` is retried after arbitrating ([loop/run.ts:93-95](../../packages/kernel/src/loop/run.ts)). `kind: tests` stories skip green, review and fix ([loop/run.ts:81-85](../../packages/kernel/src/loop/run.ts)).

## A story's steps (review on, `kind` not `tests`)

```mermaid
stateDiagram-v2
    [*] --> started: fx story run, not landed, not paused, no open defect, specs gate passed (loop/run.ts:70-78, loop/start.ts:38-41)
    started --> red: planRun needs red, no test(target): red commit (loop/run.ts:79-80, story/run.ts:6-10)
    red --> red: red gate refuses, attempt 2 of 2, red_refused record (loop/red.ts:146, 164-165)
    red --> green: red gate passes, commit test(target): red, red record (loop/red.ts:166-170)
    red --> defect: 2 refused attempts, red_failed defect (loop/red.ts:172-174)
    green --> arbitrate: open dispute before green (loop/run.ts:58-62)
    arbitrate --> green: ruling recorded, dispute closed (loop/arbitrate.ts:78-85)
    green --> review: config.review on, commit feat(target): green, green record (loop/run.ts:82-83, loop/green.ts:125-134)
    green --> defect: stuck, test_tampering, question, dispute_limit (loop/green.ts:105, 137-138, 156-158, 233-236; loop/question.ts:44)
    green --> paused: usage limit refuses the run, paused record with until (loop/agent.ts:25-31)
    review --> fix: review record holds fix findings, review not closed (loop/run.ts:84, story/review.ts:166-173)
    review --> land: no fix findings, review closed (loop/run.ts:84, 86)
    review --> defect: 2 invalid review files, review_failed defect (loop/review.ts:118)
    fix --> arbitrate: developer dispute in the fix round (loop/run.ts:24, 58)
    fix --> land: review closed, review_fixed record (loop/fix.ts:176-178)
    fix --> defect: 2 attempts without a closed round, review_red_failed defect (loop/fix.ts:180-181)
    land --> landed: no uncommitted changes, order and integrity ok, build gate passes, merge ok, landed record (loop/land.ts:125-140)
    land --> defect: merge conflict, conflict defect (loop/land.ts:134-137)
    paused --> started: fx story run after until: startStory reuses the story, the plan recomputes (loop/run.ts:71-72, 76-79)
    defect --> started: fx story retry --reason --cause clears it; the next run reuses the story and recomputes the plan (loop/run.ts:73-74, 76-79, 129-146)
```

Side states at any agent step: `paused` (usage limit: [loop/red.ts:151-152](../../packages/kernel/src/loop/red.ts), [loop/green.ts:99-100](../../packages/kernel/src/loop/green.ts), [loop/review.ts:100-101](../../packages/kernel/src/loop/review.ts), [loop/fix.ts:158-159](../../packages/kernel/src/loop/fix.ts), [loop/arbitrate.ts:64-65](../../packages/kernel/src/loop/arbitrate.ts)), an `infrastructure` defect ([loop/agent.ts:34-38](../../packages/kernel/src/loop/agent.ts)) and a `question` defect ([loop/red.ts:155-156](../../packages/kernel/src/loop/red.ts), [loop/green.ts:108-109](../../packages/kernel/src/loop/green.ts)) can occur at any step that runs an agent; the diagram shows them on green for readability.

Notes on the diagram:

- `paused` and `defect` are side states of the story, not steps that run: while a `paused` record's `until` is ahead the run refuses with `STORY_PAUSED` ([loop/run.ts:71-72](../../packages/kernel/src/loop/run.ts)); while a defect is open (no `build` override at or after it, and no answer for a `question` defect) the run refuses with `DEFECT_OPEN` ([loop/run.ts:42-45, 73-74](../../packages/kernel/src/loop/run.ts), [story/run.ts:24-36](../../packages/kernel/src/story/run.ts)). `fx story retry` writes the override and gate records that clear it ([loop/run.ts:129-146](../../packages/kernel/src/loop/run.ts)).
- Every agent run of every step writes a record in `.factory/state/runs.jsonl` ([engine/claude-code.ts:145-157](../../packages/kernel/src/engine/claude-code.ts), `recordRun`); infrastructure retries re-run the engine with the same input, every try is a run record ([loop/agent.ts:14-22](../../packages/kernel/src/loop/agent.ts), [story/retry-policy.ts](../../packages/kernel/src/story/retry-policy.ts)).
- The green step is a developer loop of at most `config.max_green_runs` attempts ([loop/green.ts:94](../../packages/kernel/src/loop/green.ts)); the fix round's developer step is the same function with `step: "review_fixed"` and proofs ([loop/fix.ts:175](../../packages/kernel/src/loop/fix.ts), [loop/green.ts:73-139](../../packages/kernel/src/loop/green.ts)).
- The fix round's start is planned from the records and commits: `fresh`, `resume` (the round's tests are committed and recorded) or `reset` (the review commit is taken back with a `discard` record) ([story/fix.ts:98-106](../../packages/kernel/src/story/fix.ts), [loop/fix.ts:140-143](../../packages/kernel/src/loop/fix.ts), [loop/fix.ts:92-97](../../packages/kernel/src/loop/fix.ts)).
- Verifier diagnosis runs before a `defect` record of the kinds `red_failed`, `stuck`, `ruling_failed`, `review_red_failed` when `story_loop.diagnose` is on ([loop/diagnose.ts:40-48](../../packages/kernel/src/loop/diagnose.ts), [story/diagnosis.ts:18-22](../../packages/kernel/src/story/diagnosis.ts)); a usage-limit refusal of the verifier pauses instead of defecting ([loop/diagnose.ts:33-34](../../packages/kernel/src/loop/diagnose.ts)).

## A `kind: tests` story's steps

```mermaid
stateDiagram-v2
    [*] --> started: fx story run, same guards (loop/run.ts:70-78)
    started --> red: planRun needs red; the test author may write the predicted files outside src (loop/run.ts:80, loop/red.ts:142)
    red --> land: no green, no review, no fix step (loop/run.ts:81-85)
    land --> landed: build gate passes; the review-closed item is covered by the kind (loop/land.ts:65, 139)
```

Notes: the red gate of a `kind: tests` story wants **passing** tests — a story test that does not pass on the current code is refused with `RED_TEST_FAILING` ([story/red.ts:66, 102](../../packages/kernel/src/story/red.ts)); the landing's `review-closed` item is covered by the story kind ([loop/land.ts:65](../../packages/kernel/src/loop/land.ts)); there is no green step and no review ([loop/run.ts:81-85](../../packages/kernel/src/loop/run.ts), REQ-016/S-6, [CHANGELOG](../../CHANGELOG.md)).

## Transitions, conditions, records

| # | Transition | Condition | Record it writes (`.factory/state/` unless noted) | file:line |
|---|---|---|---|---|
| 1 | (none) → started | not landed, not paused, no open defect; specs gate passed; story and integration branches and the worktree created | `steps.jsonl`: `started` (only when the story branch is created) | loop/start.ts:35-52 |
| 2 | started → red | `planRun`: no `test(target): red` commit on the story branch | — | loop/run.ts:79-80, story/run.ts:6-10 |
| 3 | red → red (refused) | red gate problems (`checkRed` + lint of the changed test files + type check), attempt 1 of 2 | `steps.jsonl`: `red_refused` with `attempt` and `problems` | loop/red.ts:117-125, 146, 164-165 |
| 4 | red → green | red gate passes: commit `test(target): red` | `steps.jsonl`: `red` with the test-folder fingerprints | loop/red.ts:166-170 |
| 5 | red → defect | 2 refused attempts | `steps.jsonl`: `defect` kind `red_failed` (diagnosed when enabled) | loop/red.ts:172-174, loop/diagnose.ts:40-48 |
| 6 | any agent step → paused | the engine reports the usage limit; `until` = the reset time, else 5 h later | `steps.jsonl`: `paused` with `until`; the step returns `USAGE_LIMIT` | loop/agent.ts:25-31, story/run.ts:44-50 |
| 7 | any agent step → defect | the engine failed, not the usage limit | `steps.jsonl`: `defect` kind `infrastructure` | loop/agent.ts:34-38 |
| 8 | green → defect | integrity check fails (tests changed or missing) | `steps.jsonl`: `defect` kind `test_tampering` | loop/green.ts:103-106 |
| 9 | green/fix → dispute | the developer writes `.fx/dispute.yaml` (valid), or the factory opens one: only-the-linter failures (automatic lint dispute) or failures out of the developer's reach | `steps.jsonl`: `dispute` with `n`, `test`, `title`, `criterion`, `claim`, `evidence`; the developer's changes are discarded | loop/green.ts:142-164, 118-122, 213-231 |
| 10 | dispute → defect | 2 disputes already open on the story (`MAX_DISPUTES`) | `steps.jsonl`: `defect` kind `dispute_limit` | loop/green.ts:32, 155-158 |
| 11 | green → defect | `max_green_runs` exhausted, or failing checks lie only out of the developer's reach | `steps.jsonl`: `defect` kind `stuck` (with `CHECK_OUT_OF_REACH` problems) | loop/green.ts:137-138, 233-236 |
| 12 | any agent step → defect | the agent writes `.fx/question.yaml` (blocking question) | `questions.jsonl`: `question` record + `steps.jsonl`: `defect` kind `question` | loop/question.ts:31-44 |
| 13 | open dispute → arbitrate | before green or the fix round, an open dispute exists; a `DISPUTE_OPEN` answer loops back after arbitrating | — | loop/run.ts:51-64, 93-95 |
| 14 | arbitrate → ruling | the test author writes `.fx/ruling.yaml` (2 attempts); accepted after a green commit judged by the fix round's test gate, before it by the red gate | `steps.jsonl`: `ruling` with `n`, `verdict`, `reason` (+ fingerprints when accepted); commit `test(target): dispute <n>` when accepted | loop/arbitrate.ts:56, 59-86 |
| 15 | arbitrate → defect | 2 attempts without a valid ruling | `steps.jsonl`: `defect` kind `ruling_failed` | loop/arbitrate.ts:87-88 |
| 16 | green → review | `config.review` on and kind not `tests`; checks pass: commit `feat(target): green` | `steps.jsonl`: `green` | loop/run.ts:82-83, loop/green.ts:125-134 |
| 17 | review → review record | the reviewer writes `.fx/review.yaml` (2 attempts); every proof replayed (a mutation proof is not replayed, counted as failing); findings classified `fix` / `unproven` / `advisory` | `steps.jsonl`: `review` with the classified `findings` | loop/review.ts:94-117, story/review.ts:151-164 |
| 18 | review → defect | 2 invalid review files | `steps.jsonl`: `defect` kind `review_failed` | loop/review.ts:118 |
| 19 | fix round start | `planFixRound` from the records and commits: `fresh`, `resume` (round tests committed and recorded), `reset` (take the review commit back) | `steps.jsonl`: `discard` with `paths` on a reset | story/fix.ts:98-106, loop/fix.ts:92-97, 140-143 |
| 20 | fix → round tests | the test author writes the round's tests (2 attempts), judged by the round's red gate (criteria, budget, lint, types) | commit `test(target): review` (test folder only); `steps.jsonl`: `review_red` with fingerprints | loop/fix.ts:150-174, 59-82 |
| 21 | fix → review_fixed (tests alone) | every finding's proof passes after the round's tests | `steps.jsonl`: `review_fixed` | loop/fix.ts:165-167, 176-178 |
| 22 | fix → developer | some findings need the developer: the `review_fixed` developer step replays the proofs after its commit; a failed proof takes the commit back | `steps.jsonl`: `review_fixed`; commit `feat(target): review fix` | loop/fix.ts:175, loop/green.ts:123-134 |
| 23 | fix → defect | 2 attempts without a closed round | `steps.jsonl`: `defect` kind `review_red_failed` | loop/fix.ts:180-181 |
| 24 | review/fix → land | no fix findings, or the review is closed (`review_fixed` follows the review record) | — | loop/run.ts:84-86, story/review.ts:166-173 |
| 25 | land → landed | no uncommitted changes (`STORY_UNCOMMITTED`), commit order ok, integrity ok, build gate passes | `steps.jsonl`: `landed`; `gates.jsonl`: `build` gate record; `.factory/requests/REQ-nnn/checklists/build-S-n.yaml` (checklist); git: merge commit `land(<target>)` on the integration branch, then the state-records commit `state(<target>): records`; the worktree is removed | loop/land.ts:121-144, 50-76, 86, 101-118 |
| 26 | land → defect | the merge into the integration branch conflicts | `steps.jsonl`: `defect` kind `conflict` | loop/land.ts:134-137 |
| 27 | open defect → cleared | `fx story retry <target> --reason "<text>" --cause <code\|test\|spec\|environment\|kernel>`: a `build` override at or after the defect clears it (a `question` defect also with an answer record) | `overrides.jsonl`: override record + `gates.jsonl`: overridden `build` gate record | loop/run.ts:129-146, story/run.ts:24-36 |
| 28 | kind: tests flow | green, review and fix are skipped; the red gate wants passing tests (`RED_TEST_FAILING`); the landing covers `review-closed` by the kind | the same records as rows 1, 3, 4, 25 | loop/run.ts:80-86, story/red.ts:66, 102, loop/land.ts:65 |

## Questions

1. Scope note, not a doubt: this map covers `fx story run` and the step functions. The specs gate (`fx gate specs`, a precondition of `start` via `gateStatus`, [loop/start.ts:37-41](../../packages/kernel/src/loop/start.ts)) and `fx story amend` ([loop/amend.ts](../../packages/kernel/src/loop/amend.ts)) are outside it — they belong to the request stages, not to a story's run. If the W2 scheduler needs them mapped too, say so.
2. The `question` defect kind is cleared by an answer record in `questions.jsonl` ([story/run.ts:33-35](../../packages/kernel/src/story/run.ts)); the answer itself is written by `fx question answer` ([cli/commands/inbox.ts](../../packages/kernel/src/cli/commands/inbox.ts)) — I did not trace that command's full path, only its record.

## Appendix: commands

The map is a reading, not a computation; every citation above can be checked with:

```bash
# the run plan and guards
sed -n '67,100p' packages/kernel/src/loop/run.ts
# the step names and defect kinds
sed -n '5,7p' packages/kernel/src/story/steps.ts
# the record appends (one grep over the loop and engine)
grep -rn "appendStep\|appendRecord\|recordRun" packages/kernel/src/loop/ packages/kernel/src/engine/claude-code.ts | grep -v import
```