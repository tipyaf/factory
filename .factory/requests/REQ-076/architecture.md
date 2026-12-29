---
format: 1
request: REQ-076
---
## Modules
The kernel only. New pure files: `gate/notes-items.ts` (which items the two `Notes` lines ask of the verifier), `story/notes-lines.ts` (which lines an agent may add), `story/spec-correct.ts` (who can correct a refusal, and how many rounds are left), `story/stage-question.ts` (the question a refusal becomes), `story/need.ts` (the Need: its fingerprint and the appended answer). The loop, the CLI commands and the scheduler stay thin around them.

## Interfaces
- `noteItems` — (requestText: string, checklist: boolean) => ("security-line-true" | "probe-line-true")[]
- `requestAsJudged` — (requestText: string, { written: boolean, lines: string[] }) => string, the `request.md` the breakdown and architecture verdicts read
- `notesAddition` — ({ before, after, demanded: { security, probe }, judged: boolean, own?: string[], refused?: ("security" | "probe")[] }) => { added: string[], problems: Problem[] }; code `SPEC_WRITE_NOTES`
- `spec_written.notes` — the lines the writer added, a field of the step record
- `correctionClass` — ({ stage, problems, judged, own, written, answered }) => "writer" | "person" | "none"
- `refusedFamilies` — (gateRecords, steps) => ("security" | "probe")[], the families whose `No …` line of the writer the verifier refused
- `spec_correction` — a step record written before a correction run: target, stage, round, problems
- `roundsLeft` — (steps, questions, target, stage) => number, of at most 2 since the latest answer
- `stageQuestion` — ({ request, stage, topic, problems, questions }) => question record with `stage` and `topic` ("correction" | "need")
- `--ask` — option of `fx spec write` and `fx spec breakdown`: a refusal that no round can correct becomes a question and the command exits 0
- `appendNeed` — (requestText: string, answer: string) => { text: string, problems: Problem[] }
- `need_judged` — a step record: result, verifier run, and `need`, the fingerprint of the Need text judged

## Data changes
New optional fields of state records: `notes` (step `spec_written`), `stage` and `topic` (question), `actor` (answer of a Need question). Two new step names, `spec_correction` and `need_judged`. Older records stay valid.

## Stories
### S-1 — The verifier judges the security and probe lines
Component: kernel
Depends on: none
Interfaces: noteItems, requestAsJudged
Predicted files:
- packages/kernel/src/gate/notes-items.ts
- packages/kernel/src/cli/commands/gate.ts
- packages/kernel/src/story/prompts.ts
- packages/kernel/src/story/steps.ts
- packages/kernel/playbooks/prompts/request-verdict.md
- packages/kernel/playbooks/prompts/rule-security-line-true.md
- packages/kernel/playbooks/prompts/rule-probe-line-true.md

### S-2 — The spec writer writes the security and probe lines
Component: kernel
Depends on: S-1
Interfaces: notesAddition, spec_written.notes
Predicted files:
- packages/kernel/src/loop/seen-lines.ts
- packages/kernel/src/story/notes-lines.ts
- packages/kernel/src/story/spec-write.ts
- packages/kernel/src/loop/spec-write.ts
- packages/kernel/playbooks/spec-writer.md
- packages/kernel/playbooks/prompts/spec-write.md

### S-3 — A refused specs stage goes back to the writer
Component: kernel
Depends on: S-2
Interfaces: correctionClass, roundsLeft, refusedFamilies, spec_correction, notesAddition
Predicted files:
- packages/kernel/src/story/spec-correct.ts
- packages/kernel/src/story/spec-write.ts
- packages/kernel/src/story/notes-lines.ts
- packages/kernel/src/loop/spec-write.ts
- packages/kernel/src/story/steps.ts
- packages/kernel/src/cli/commands/gate.ts
- packages/kernel/playbooks/prompts/spec-correct.md

### S-4 — What no round corrects becomes a question and a wait
Component: kernel
Depends on: S-3
Interfaces: stageQuestion, --ask, correctionClass, roundsLeft
Predicted files:
- packages/kernel/src/story/stage-question.ts
- packages/kernel/src/story/schedule.ts
- packages/kernel/src/loop/schedule-state.ts
- packages/kernel/src/loop/spec-write.ts
- packages/kernel/src/story/spec-write.ts
- packages/kernel/src/cli/commands/spec-check.ts
- packages/kernel/playbooks/prompts/spec-correct.md

### S-5 — The Need is judged before the planner is paid
Component: kernel
Depends on: S-4
Interfaces: appendNeed, need_judged, stageQuestion
Predicted files:
- packages/kernel/src/story/need.ts
- packages/kernel/src/loop/planner.ts
- packages/kernel/src/story/steps.ts
- packages/kernel/src/cli/commands/spec-check.ts
- packages/kernel/src/cli/commands/gate.ts
- packages/kernel/src/cli/commands/inbox.ts
- packages/kernel/playbooks/prompts/need-verdict.md

## Decisions
- D-1 — The two lines are judged by items that only the verifier knows, not by new checklist items: an agent cannot mark its own excuse as covered (cites: ADR-0001, CODE-004)
- D-2 — A script decides which bytes an agent may add to `request.md`; the model judges only their meaning (cites: ADR-0064, ADR-0068)
- D-3 — Rounds are counted from records written before the run, so a killed run is counted (cites: CODE-004)
- D-4 — A question is asked only when the caller passes `--ask`, as the scheduler does: by hand, the exit codes of the commands do not change (cites: CODE-002)
- D-5 — The person's answer is appended to the Need by the kernel, word for word; no agent writes it (cites: CODE-004, ADR-0064)

## Risks
- The verifier can refuse a text it passed before. A passing `need-described` verdict is kept while the Need is unchanged (S-5); other items are not covered.
- REQ-074 changes `loop/schedule-state.ts` and `story/schedule.ts`: S-4 is rebased on it and its acceptance criteria are read again then.
