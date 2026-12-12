# Map of the code that assumes a story target

- Data as of `8a76e8d` (`origin/main`, verified with `git rev-parse --short origin/main` on 2026-12-12).
- Source: read-only reading of `packages/kernel/src/**` and `packages/kernel/test/**`. Paths below are relative to `packages/kernel/src/` for the table and to `packages/kernel/test/` for the tests. Every row cites `file:line` that was read at that commit.
- Purpose: lot 2.6 will let gates and checklists run on a request target (`REQ-nnn`), not only a story (`REQ-nnn/S-n`). This is the raw map of the code that assumes a story target today. No recommendation, no design.
- A "target" is the string that names what a gate, a checklist or a run is about. Today every such string that reaches the code is validated against one regex, `TARGET` ([gate/checklist.ts:6](../../packages/kernel/src/gate/checklist.ts)), which requires the `/S-n` part. The table lists what each place would need differently for a target without it.

## The table

### Target regexes and parsers

| file:line | what it assumes | what a request target would need there |
|---|---|---|
| [gate/checklist.ts:6](../../packages/kernel/src/gate/checklist.ts) | `TARGET = /^REQ-\d{3,}\/S-[1-9]\d*$/`, the one regex the CLI commands and the checklist `target` field validate against | would also accept a target with no `/S-n` part |
| [gate/checklist.ts:75](../../packages/kernel/src/gate/checklist.ts) | comment fixes the checklist file name as `checklists/<stage>-S-<n>.yaml` | the name would cover a request-level checklist too |
| [gate/checklist.ts:107-108](../../packages/kernel/src/gate/checklist.ts) | `TARGET_INVALID` text: "`target` must be a full story ID such as `REQ-002/S-1`" | the text would cover a request-only target |
| [gate/run.ts:20](../../packages/kernel/src/gate/run.ts) | `GateInput.target` documented as "Full story ID, already validated, for example `REQ-010/S-1`" | the doc would cover a request target |
| [spec/story.ts:17](../../packages/kernel/src/spec/story.ts) | `STORY_ID = /^S-[1-9]\d*$/`: a story file's `id` is `S-<n>` | a request target reads no story file; the request's own format is checked by [spec/request.ts](../../packages/kernel/src/spec/request.ts), and `request.md` has no `id` of that form to match |
| [story/review.ts:24](../../packages/kernel/src/story/review.ts) | `FULL_AC_ID = /^REQ-\d+\/S-\d+\/AC-\d+$/`: a review finding's `criterion` must be a story AC ID | a request-level criterion would need its own ID form; today only story ACs match |
| [story/dispute.ts:33](../../packages/kernel/src/story/dispute.ts) | the same `FULL_AC_ID` for a dispute's `criterion` ([story/dispute.ts:81](../../packages/kernel/src/story/dispute.ts) message) | same |
| [story/dispute.ts:135](../../packages/kernel/src/story/dispute.ts) | `AC_IN_TITLE = /^REQ-\d+\/S-\d+\/AC-\d+(?!\d)/`: a test is tied to its criterion by a story AC prefix in its title | request-level test titles would not match |
| [check/coverage.ts:20](../../packages/kernel/src/check/coverage.ts) | `AC_PREFIX = /^(REQ-\d+\/S-\d+)\/AC-\d+(?!\d)/`: test titles name story ACs | request-level test titles would not match |
| [check/debt.ts:14](../../packages/kernel/src/check/debt.ts) | a review record is kept only when its target matches `^<request>/S-\d+$` | review records of a request target would be skipped |
| [check/debt.ts:6-8](../../packages/kernel/src/check/debt.ts) | `storyNumber` reads the number after the last `-` to order targets | a request ID has no such number |
| [check/report.ts:4-5](../../packages/kernel/src/check/report.ts) | `fullCriterionIds` builds `<request>/<story>/AC-<n>` IDs | request-level criteria have no AC suffix form |

### Target splitting and file reading

| file:line | what it assumes | what a request target would need there |
|---|---|---|
| [story/workspace.ts:19](../../packages/kernel/src/story/workspace.ts) | `target.split("/")` yields request and story for every branch and worktree name | a request target has no story part to split |
| [gate/run.ts:83](../../packages/kernel/src/gate/run.ts) | `target.split("/")` yields request and story for the folder, checklist and story paths | same |
| [loop/story-context.ts:41-44](../../packages/kernel/src/loop/story-context.ts) | `openStory` reads `stories/<story>.md` and fails `STORY_NOT_FOUND` when absent | a request target would read `request.md` instead |
| [loop/story-context.ts:57](../../packages/kernel/src/loop/story-context.ts) | `dependsOn` expanded to `<request>/<S-n>` full IDs | a request target has no `depends_on` of its own |
| [loop/story-context.ts:59](../../packages/kernel/src/loop/story-context.ts) | criteria built as `<target>/AC-<n>` from the story's criteria | `request.md` has no Acceptance criteria section |
| [loop/amend.ts:35](../../packages/kernel/src/loop/amend.ts) | the request's stories listed by `/^S-[1-9]\d*\.md$/` | a request target has no story files to list |
| [loop/amend.ts:75](../../packages/kernel/src/loop/amend.ts) | `target.split("/")` for the request and the story | same as [gate/run.ts:83](../../packages/kernel/src/gate/run.ts) |
| [loop/amend.ts:83](../../packages/kernel/src/loop/amend.ts) | re-gated targets built as `<request>/<S-n>` from the story list | a request target comes from nowhere in that list |
| [gate/verdict.ts:64-67](../../packages/kernel/src/gate/verdict.ts) | nothing: `refusedPath` already returns `.factory/requests/<request>/request.md` when the target has no `/S-n` | already handles a story-less target, though no code path passes one today (see Questions) |

### Checklist paths

| file:line | what it assumes | what a request target would need there |
|---|---|---|
| [gate/run.ts:85](../../packages/kernel/src/gate/run.ts) | the checklist is read from `<request folder>/checklists/<stage>-<story>.yaml` | a request target would need a checklist name without a story part |
| [gate/run.ts:86](../../packages/kernel/src/gate/run.ts) | the story text is read from `<request folder>/stories/<story>.md` | a request target would read `request.md` |
| [cli/commands/gate.ts:115-117](../../packages/kernel/src/cli/commands/gate.ts) | gate layer 3 splits the target and reads `stories/<story>.md` | same as [gate/run.ts:86](../../packages/kernel/src/gate/run.ts) |
| [cli/commands/gate.ts:119](../../packages/kernel/src/cli/commands/gate.ts) | gate layer 3 reads `checklists/<stage>-<story>.yaml` | same as [gate/run.ts:85](../../packages/kernel/src/gate/run.ts) |
| [loop/land.ts:67-68](../../packages/kernel/src/loop/land.ts) | the landing writes `checklists/build-<story>.yaml` | a request-level landing would write a different name |
| [loop/land.ts:95-96](../../packages/kernel/src/loop/land.ts) | the state commit's candidates include `checklists/build-<story>.yaml` | same |
| [story/land.ts:106-107](../../packages/kernel/src/story/land.ts) | `stateCommitFiles` picks the target's `build-<story>.yaml` | same |
| [story/land.ts:92-98](../../packages/kernel/src/story/land.ts) | `buildChecklist` writes `stage: build` and the target into the checklist | the checklist `target` would be a request ID, which [gate/checklist.ts:6](../../packages/kernel/src/gate/checklist.ts) rejects today |
| [story/sync.ts:5](../../packages/kernel/src/story/sync.ts) | `CHECKLIST = /^\.factory\/requests\/[^/]+\/checklists\/build-S-[^/]+\.yaml$/`: only story `build` checklists are state files `fx state sync` keeps | a request-level checklist would not match and would not be kept |
| [story/amend.ts:10](../../packages/kernel/src/story/amend.ts) | `BUILD_CHECKLIST = /\/checklists\/build-S-[^/]+\.yaml$/` excludes `build` checklists from the amended files | same `S-` assumption |

### Gate stages

| file:line | what it assumes | what a request target would need there |
|---|---|---|
| [gate/required-items.ts:2](../../packages/kernel/src/gate/required-items.ts) | `STAGES = ["specs", "build"]`; both stages run per story target, reading a story file | the stages would have to accept a request target |
| [gate/run.ts:42-53](../../packages/kernel/src/gate/run.ts) | every earlier stage needs a passing, unchanged record for the same target | the records would carry the request target |
| [gate/run.ts:64-74](../../packages/kernel/src/gate/run.ts) | the specs stage's decision check reads the story's `component` and `predicted_files` front matter | `request.md` has neither field ([spec/request.ts:19-20](../../packages/kernel/src/spec/request.ts)) |
| [gate/run.ts:111-116](../../packages/kernel/src/gate/run.ts) | the story text is parsed with `checkStorySource` and the decision check runs on it | the story parser does not apply to `request.md` |
| [gate/run.ts:117-123](../../packages/kernel/src/gate/run.ts) | `upstreamSet` takes `request`, `story`, the story's `depends_on` and rules | a request target has no story and no `depends_on` of its own |
| [gate/fingerprint.ts:10-19](../../packages/kernel/src/gate/fingerprint.ts) | `UpstreamSource` fields are `request` and `story` | `story` would be absent for a request target |
| [gate/fingerprint.ts:28-32](../../packages/kernel/src/gate/fingerprint.ts) | upstream paths include `stories/<story>.md` and the `depends_on` stories | same |
| [loop/start.ts:38-40](../../packages/kernel/src/loop/start.ts) | the start step requires the target's valid `specs` gate ([story/workspace.ts:41](../../packages/kernel/src/story/workspace.ts): `GATE_NOT_PASSED`) | a request target would need its own request-level specs gate record |

### State records, commit subjects, prompts

| file:line | what it assumes | what a request target would need there |
|---|---|---|
| [state/records.ts:16-27](../../packages/kernel/src/state/records.ts) | `GateRecord.target` is a free string; no format is checked when it is written | records of request targets would carry `REQ-nnn` with nothing checking the shape |
| [state/records.ts:33-43](../../packages/kernel/src/state/records.ts) | `OverrideRecord.target` same | same |
| [story/steps.ts:5-16](../../packages/kernel/src/story/steps.ts) | `StepRecord.target` is a free string; the step vocabulary (`started`, `red`, `green`, …) is the story loop's | request-level runs would record steps outside that vocabulary |
| [measure/record.ts:30-34](../../packages/kernel/src/measure/record.ts) and [measure/record.ts:71](../../packages/kernel/src/measure/record.ts) | `RunRecord.target` only checked non-empty | no shape to change; a request target passes |
| [story/run.ts:6-10](../../packages/kernel/src/story/run.ts) | `planRun` looks for the commit subjects `test(<target>): red` and `feat(<target>): green` | the subjects embed the target as a story ID |
| [story/land.ts:44-45](../../packages/kernel/src/story/land.ts) and [story/land.ts:58-59](../../packages/kernel/src/story/land.ts) | `checkCommitOrder` expects `test(<target>): red`, `feat(<target>): green`, `test(<target>): review`, `feat(<target>): review fix` | same convention |
| [story/fix.ts:98-104](../../packages/kernel/src/story/fix.ts) | `planFixRound` looks for `test(<target>): review` | same |
| [loop/land.ts:86](../../packages/kernel/src/loop/land.ts) | the merge commit message is `land(<target>)` | the message embeds the target |
| [loop/land.ts:113](../../packages/kernel/src/loop/land.ts) | the state commit message is `state(<target>): records` | same |
| [loop/amend.ts:65](../../packages/kernel/src/loop/amend.ts) | the amendment commit message is `spec(<target>): amend` | same |
| [loop/story-tests.ts:86](../../packages/kernel/src/loop/story-tests.ts) | a story's test files are those whose text contains `<target>/AC-` | request-level tests would name request-level IDs |
| [story/workspace.ts:23-25](../../packages/kernel/src/story/workspace.ts) | branches `fx/<request>/integration`, `fx/<request>/<story>` and worktree `<request>-<story>` | a request target has no story branch or worktree name |
| [story/prompts.ts:74-75](../../packages/kernel/src/story/prompts.ts), [story/prompts.ts:121](../../packages/kernel/src/story/prompts.ts), [story/prompts.ts:166](../../packages/kernel/src/story/prompts.ts), [story/prompts.ts:215](../../packages/kernel/src/story/prompts.ts), [story/prompts.ts:248](../../packages/kernel/src/story/prompts.ts), [story/prompts.ts:306](../../packages/kernel/src/story/prompts.ts) and [story/green.ts:69](../../packages/kernel/src/story/green.ts) | every agent prompt calls the target a story ("Write the tests of story …", "gate of story …") | the wording would name the target's kind |

### Cost caps and reports

| file:line | what it assumes | what a request target would need there |
|---|---|---|
| [measure/caps.ts:26-29](../../packages/kernel/src/measure/caps.ts) | the request ID is `target.split("/")[0]`; request spend sums runs whose target starts with `<requestId>/` | a run on a request target would count toward the story cap only, not the request sum |
| [measure/report.ts:41-42](../../packages/kernel/src/measure/report.ts) | nothing: `selected` already matches an exact target or a `<target>/` prefix | already accepts a request ID |

### CLI usage lines and argument checks

| file:line | what it assumes | what a request target would need there |
|---|---|---|
| [cli/commands/gate.ts:21-26](../../packages/kernel/src/cli/commands/gate.ts) | `USAGE`: `fx gate <stage> <REQ-nnn/S-n>`, `fx gate status <REQ-nnn/S-n>`, `fx gate override <stage> <REQ-nnn/S-n> …` | the usage would show a request target |
| [cli/commands/gate.ts:75](../../packages/kernel/src/cli/commands/gate.ts) | `override` refuses any target failing `TARGET.test` | would accept a request target |
| [cli/commands/gate.ts:188](../../packages/kernel/src/cli/commands/gate.ts) | `gate` and `status` refuse any target failing `TARGET.test` | would accept a request target |
| [cli/commands/story.ts:17](../../packages/kernel/src/cli/commands/story.ts) | `USAGE`: `fx story start|red|green|land|arbitrate|review|fix|run|status <REQ-nnn/S-n>` | the story command takes story targets only |
| [cli/commands/story.ts:65](../../packages/kernel/src/cli/commands/story.ts) | `valid()` refuses any target failing `TARGET.test` | same command surface |
| [cli/commands/story.ts:73](../../packages/kernel/src/cli/commands/story.ts) | summary "Run the story loop: story start|… <REQ-nnn/S-n>" | the summary text |
| [cli/commands/spec-check.ts:9](../../packages/kernel/src/cli/commands/spec-check.ts) | `USAGE`: `fx spec amend <REQ-nnn/S-n> --reason "<text>"` | the usage would show a request target |
| [cli/commands/spec-check.ts:16](../../packages/kernel/src/cli/commands/spec-check.ts) | `amend` refuses any target failing `TARGET.test` | would accept a request target |
| [cli/commands/check.ts:111](../../packages/kernel/src/cli/commands/check.ts) | coverage lists story files by `/^S-\d+\.md$/` | a request target would have no story files to list |
| [cli/commands/check.ts:118-119](../../packages/kernel/src/cli/commands/check.ts) | coverage builds `<request>/<S-n>` story IDs and full AC IDs | request-level criteria have no such IDs |

Two usage lines already take request-level arguments and need nothing: [cli/commands/check.ts:16](../../packages/kernel/src/cli/commands/check.ts) (`fx check coverage [<REQ-nnn> ...]`, `fx check debt <REQ-nnn>`, with the request folders filtered by `/^REQ-\d+$/` at [cli/commands/check.ts:66](../../packages/kernel/src/cli/commands/check.ts) and [cli/commands/check.ts:100](../../packages/kernel/src/cli/commands/check.ts)) and [cli/commands/runs.ts:7](../../packages/kernel/src/cli/commands/runs.ts) (`--target <REQ-nnn or REQ-nnn/S-n>`).

## Tests that pin these assumptions

Test titles below are quoted as they are in the files; paths are relative to `packages/kernel/test/`.

Target regex and checklist `target`:

- `unit/gate/checklist.test.ts:119` — "REQ-003/S-1/AC-5 invalid target, format and keys": refuses `xREQ-003/S-2`, `REQ-003/S-2x`, `REQ-003/S-0`, `REQ-003/S-`, `7` and checks the `TARGET_INVALID` message (lines 126-130).
- `unit/gate/run-decisions.test.ts:138` — "REQ-018/S-2/AC-3 the checklist's stage and target are each checked": `CHECKLIST_MISMATCH` names the checklist's target.
- `unit/spec/story.test.ts:87` — "REQ-002/S-3/AC-2 ID must match the file name": refuses `S-0`, `s-4`, `S-4a`, `XS-4`, `4` (pins `STORY_ID`).
- `unit/spec/request.test.ts:97` — "REQ-002/S-2/AC-4 an ID must be REQ- and at least three digits" (pins `REQUEST_ID`).
- `unit/spec/request.test.ts:142` — "REQ-002/S-2/AC-8 malformed story item" (pins `STORY_ITEM`).

AC ID forms:

- `unit/story/review-file.test.ts:69` — "REQ-018/S-5/AC-3 a criterion or a rule with text before or after the ID is refused" (pins `FULL_AC_ID` in review).
- `unit/story/dispute.test.ts:36` — "REQ-009/S-1/AC-2 names a missing claim, a partial criterion and an extra key": `criterion: AC-2` refused (pins `FULL_AC_ID` in dispute).
- `unit/check/coverage.test.ts:108` — "REQ-016/S-5/AC-3 returns a template title that starts with a full AC ID, as written" (pins `AC_PREFIX`).
- `unit/check/template-titles.test.ts:41` — "REQ-019/S-2/AC-3 names an AC only by a whole leading AC ID".
- `unit/story/red.test.ts:32` — "REQ-004/S-3/AC-3 an AC counts only when a test title starts with its full ID".

Checklist paths and state commit:

- `integration/gate/gate-command.test.ts:158` — "REQ-003/S-4/AC-4 missing checklist": stderr contains `specs-S-1.yaml` (pins the checklist path).
- `unit/gate/run.test.ts:133` — "REQ-003/S-4/AC-4 a missing checklist gives no record".
- `unit/story/state-commit.test.ts:8` — "REQ-006/S-6/AC-1 returns the state records, sorted, then the target's build checklist".
- `unit/story/state-commit.test.ts:13` — "REQ-006/S-6/AC-1 leaves out raw logs, other files and other targets' checklists".
- `unit/story/land.test.ts:86` — "REQ-004/S-6/AC-1 the landing writes a build checklist from its own checks".
- `unit/story/amend-input.test.ts:17` — "REQ-016/S-3/AC-2 keeps the changed files of the request folder, build checklists left out" (pins `BUILD_CHECKLIST`).
- `unit/story/sync.test.ts:32` — "REQ-006/S-7/AC-1 reports a diverged state file, naming it": uses `checklists/build-S-1.yaml` as fixture data (indirect; see Questions).

Gate CLI target validation:

- `integration/gate/gate-command.test.ts:168` — "REQ-003/S-4/AC-4 bad arguments exit with 2 and append nothing": `gate specs REQ-10/S-1` exits 2 (line 170).
- `integration/story/start.test.ts:37` — "REQ-004/S-1/AC-3 a dependency must have landed": `fx story start REQ-10/S-1` exits 2 (line 46).

Branch, worktree and start names:

- `unit/story/workspace.test.ts:15` — "REQ-004/S-1/AC-1 names the branches and worktree, and reads the loop settings": pins `fx/REQ-010/integration`, `fx/REQ-010/S-1`, `REQ-010-S-1` (lines 16-22).
- `integration/story/start.test.ts:9` — "REQ-004/S-1/AC-1 creates the branches, the worktree and a started record" (lines 14-17).

Commit subjects:

- `unit/story/run.test.ts:20` — "REQ-004/S-7/AC-2 red and green are skipped from the story branch commits only" (pins `planRun`'s subjects).
- `unit/story/land.test.ts:16` — "REQ-004/S-6/AC-2 checks the red commit, later commits and the green commit".
- `unit/story/land.test.ts:111` — "REQ-011/S-5/AC-1 accepts a review commit and a review fix after green".
- `integration/story/amend.test.ts:18` — "REQ-016/S-3/AC-2 re-gates, commits on the integration branch and records the amendment": commit subject `spec(REQ-010/S-1): amend` (line 42).

Debt, coverage and amend:

- `unit/check/debt.test.ts:20` — "REQ-016/S-1/AC-4 takes the advisory findings of each story's latest review, in target order" (pins the `^<request>/S-\d+$` filter).
- `integration/cli/check-debt.test.ts:88` — "REQ-016/S-1/AC-4 prints the advisory findings with their targets, then their count, and exits with 0".
- `integration/cli/check-coverage.test.ts:96` — "REQ-008/S-2/AC-1 reports the untested AC by its full ID and exits with 1": fixtures are `stories/S-1.md` files with full AC IDs in test titles (lines 66-69).
- `integration/cli/check-coverage.test.ts:147` — "REQ-008/S-2/AC-3 an argument that is not a request of the project is wrong usage and exits with 2".
- `unit/story/amend.test.ts:25` — "REQ-016/S-3/AC-1 orders the targets by story number" (pins `number()`).

Cost caps and reports:

- `unit/measure/caps.test.ts:42` — "REQ-014/S-2/AC-1 sums the spent per story and per request".
- `unit/measure/caps.test.ts:46` — "REQ-014/S-2/AC-1 a request prefix does not match a longer request ID".
- `unit/measure/report.test.ts:74` — "REQ-005/S-4/AC-2 keeps runs of the target and groups by target".
- `unit/measure/report.test.ts:96` — "REQ-016/S-5/AC-1 groups runs by the request part of their target".

Prompt wording:

- `unit/story/green.test.ts:37` — "REQ-004/S-5/AC-1 the first prompt shows the failing story tests": pins the exact text "Make the failing tests of story REQ-010/S-1 pass…" (lines 17-18).
- `integration/story/green-lint-dispute.test.ts:71` — "keeps the failure with the developer while the code has linter messages too": the developer prompt is checked to contain "Make the failing tests of story" (line 84).

## Questions

- Q1: the `CHECKLIST` regex at [story/sync.ts:5](../../packages/kernel/src/story/sync.ts) is the only place that decides which checklists `fx state sync` keeps, but no test imports `isStateFile` directly (the sync tests use a matching path as fixture data). Is the missing direct test expected, or a gap?
- Q2: `refusedPath` at [gate/verdict.ts:64-67](../../packages/kernel/src/gate/verdict.ts) already returns `request.md` for a target with no `/S-n`, yet no code path passes a story-less target to `applyVerdict` today (the CLI validates with `TARGET`, [gate/checklist.ts:6](../../packages/kernel/src/gate/checklist.ts)). Is that branch intentional preparation for request targets, or defensive code for a case that cannot occur?
- Q3: the specs gate's decision check reads `component` and `predicted_files` from the story's front matter ([gate/run.ts:64-74](../../packages/kernel/src/gate/run.ts)), and `request.md` has neither ([spec/request.ts:19-20](../../packages/kernel/src/spec/request.ts)). Nothing in the code says whether a request-level specs gate would read `request.md`'s own format or expect story-like fields.