# 02 — Spec format and `.factory/` layout

Format version: **1**. Every file below carries `format: 1`; the validator rejects any other value (ADR-0034, ADR-0054).

## Layout (ADR-0055)

```
.factory/
  project.yaml               project configuration (design section 12)
  profiles/                  stack profiles (ADR-0022)
  rules/<RULE-ID>.md         project rules, one file each (ADR-0019)
  specs/<component>/         living specs, promoted after delivery
  requests/
    REQ-001/
      request.md             the request and its design summary
      dossier/               domain.md, decisions.md, questions.md, answers.md (from W2, REQ-032)
      architecture.md        the technical plan (from W2)
      adr/P-<n>.md           ADR proposals, one file each (from W2)
      breakdown.md           the planner's breakdown of the request into stories (from W2)
      stories/S-1.md         one file per story
      checklists/<stage>-S-<n>.yaml  story gate checklists, written by the producing agent
      checklists/<stage>.yaml      request gate checklists (from W2)
      checklists/architecture.yaml the architecture gate checklist (from W2)
      checklists/breakdown.yaml    the breakdown gate checklist (from W2)
  security/                  accepted exceptions, each with a reason and an expiry date (REQ-057)
    secret-scan-allow.yaml   false positives of `fx check secrets`
    audit-allow.yaml         advisories of `fx check audit`, 30 days at most
  quality/accepted.yaml      why a list of accepted code quality findings grew (REQ-067)
  check-scope.yaml           which checks a change needs, read from the base commit (REQ-067)
  plan.yaml                  the plan of the waves: lots, requests, dependencies, estimates (REQ-044)
  state/                     L0–L2 only: run, gate and override records (JSON Lines)
```

The records in `state/` stay the truth for all of W3; the database is a copy of them. When they move is in [ADR-0062](../decisions/ADR-0062-state-records-committed-with-landing.md), amendment of 2026-12-23.

## Plan file

`.factory/plan.yaml` is the plan of the waves. The lot tables of `docs/bootstrap/03-waves.md` are generated from it. It holds no status: whether a lot is specified, in progress or done is computed, not written.

```yaml
format: 1
lots:
  - id: "2.19"                 # lane lot: ^\d+\.\d+[a-z]?$ ; lane hotfix: hotfix-REQ-nnn
    wave: W2                   # W0 to W6
    lane: lot                  # lot (default) | hotfix
    table: W2                  # the generated table that shows it (default: the wave)
    requests: [REQ-044]        # zero or more REQ-nnn
    depends_on: []             # lot ids of this plan
    estimate: { build_usd: 14.4, gates_usd: 1.7 }   # optional, numbers >= 0
    limit: { by: 2026-12-22, build_usd: 30 }        # optional: last day and build spend cap
    summary: "Computed status ..."                   # the plan text of the lot
```

A hotfix lot's id is `hotfix-` followed by its one request, and it holds exactly that request. The only top-level keys are `format` and `lots`; unknown keys are refused. Problems, each with a code, a message and a line:

- `PLAN_FORMAT`: not YAML, not a mapping, `format` other than 1, `lots` not a list.
- `PLAN_FIELD_INVALID`: an unknown key, a missing `id`, `wave` or `summary`, a value of the wrong type or pattern, a number below 0, a `by` that is not a calendar date, a hotfix lot whose requests are not exactly its own.
- `PLAN_DUPLICATE_LOT`: two lots with one id.
- `PLAN_REQUEST_TWICE`: one request in two lots.
- `PLAN_UNKNOWN_DEPENDENCY`: a `depends_on` id that no lot has.
- `PLAN_CYCLE`: the dependencies loop; the message names the lots of the loop.

A specs pull request adds its request to `.factory/plan.yaml` and runs `fx plan render`. Adding or removing a story file needs `fx plan render`.

## Request file

```markdown
---
format: 1
id: REQ-002
type: feature            # new_app | feature | bug | improvement | consultation
title: Spec format and validator
wave: W0
components: [kernel]
rules: [TST-001]
---
## Need
Why this request exists, for whom.

## Scope
What is delivered. Bullet list.

## Out of scope
What is not.

## Stories
- S-1 — Parse request and story files
- S-2 — …
```

A heading inside a fenced code block is not a heading; fences are read as CommonMark reads them (indented by up to three spaces, closed by the same sign at least as many times, with no info text).

The optional key `screens`, `changed` or `unchanged`, is for a request of type `bug` only (REQ-066); on another type, or with another value, it is `VALUE_INVALID`.

Required sections, in this order: `Need`, `Scope`, `Stories`. Optional: `Out of scope`, `Notes`. The `Stories` list must match the files in `stories/` exactly.

A request of W3, W4 or W5 names its security items in `Notes` (REQ-057), with one of these two lines. The ids are those of the checklist that `paths.security_checklist` of `.factory/project.yaml` names; an id from `SEC-150` up is a process item and is not enough alone.

```markdown
**Items this request cites**: SEC-001, SEC-011
No security item: it changes the text of one page only.
```

A request of W3 to W6 also names its probe in `Notes` (REQ-066), with one of these two lines. A probe is due when the request touches the operating system, a terminal or an outside tool.

```markdown
**Probe**: probe.md
No probe: it changes the text of one page only.
```

`Probe: <file>` names a file of the request folder that is not blank, without `/`, `\` or `..`, and not a symbolic link (`PROBE_FILE_MISSING`). `No probe: <reason>` holds at least 10 characters. With neither line, or a reason too short, the specs gate of the request reports `PROBE_LINE_MISSING`; the specs verifier judges whether the reason holds.

**Who writes the two lines** (REQ-076). A person may write them. When a line is missing, the spec writer adds it, and the kernel accepts from the writer only added lines of these forms: `**Items this request cites**: SEC-nnn, SEC-nnn`, `No security item: <reason>`, `**Probe**: probe.md` and `No probe: <reason>`, with a reason of 10 to 400 characters that holds no comment opening, three backticks or control character. When `specs` is not in `gates.verify`, only `**Probe**: probe.md` is accepted. Any other change of `Notes` is refused (`SPEC_WRITE_NOTES`). Whoever wrote the lines, the specs verifier judges them (`security-line-true`, `probe-line-true`). The breakdown and plan verdicts read `request.md` without what the kernel accepted from the writer.

## Story file

```markdown
---
format: 1
id: S-2
request: REQ-002
title: Validate front matter
component: kernel
depends_on: [S-1]
rules: [TST-001, TST-003]
request_sections: [Scope]               # optional, `##` headings of request.md
predicted_files:
  - packages/kernel/src/spec/front-matter.ts
test_budget: { max_tests_per_ac: 3 }   # optional, overrides the project budget
---
## Behaviour
What the code does, in plain sentences. Inputs, outputs, errors.

## Acceptance criteria

### AC-1 — Rejects an unknown format version
Given a story file whose front matter has `format: 2`
When the validator runs on it
Then it reports `FORMAT_UNSUPPORTED` at line 2
And it exits with code 1
Level: unit

## Out of scope
- …
```

- Required sections: `Behaviour`, `Acceptance criteria`. Optional: `Out of scope`, `Notes`.
- **AC heading**: `### AC-<n> — <title>`, numbered from 1 without gaps.
- **AC body**: at least one `Given`, exactly one `When`, at least one `Then`; extra lines start with `And`. Then `Level: unit | integration | e2e`. Optional `Source: need | mockup:<screen>/<state> | rule:<RULE-ID>` (default `need`).
- **IDs**: request `REQ-<3+ digits>`; story `S-<n>`; full forms `REQ-002/S-2` and `REQ-002/S-2/AC-1`. `REQ-010` is reserved for test fixtures of the kernel and is never a real request: the loop finds a story's tests by their AC IDs, and kernel tests already use `REQ-010/S-1/AC-…` in their sources.
- **Tests** name the full AC ID at the start of their title: `it("REQ-002/S-2/AC-1 rejects an unknown format version", …)`.
- `request_sections` (optional) is a list of `##` headings of `request.md`, written as the text of the heading. The specs verifier of the story gets the text of those sections, in the order listed. `fx spec check` refuses a heading that `request.md` does not have (`REQUEST_SECTION_UNKNOWN`) or has more than once (`REQUEST_SECTION_AMBIGUOUS`). There is no limit on the number of headings.
- `depends_on` lists stories of the same request; cross-request dependencies go through the request's `Notes` until W2.
- No status, step or date in spec files: those are state records. The same holds for the plan and bootstrap documents ([03-waves.md](03-waves.md), [04-user-needs.md](04-user-needs.md), the READMEs): a status is computed from records, never written by hand ([README.md](README.md), build process rules).

## Breakdown (from W2)

`breakdown.md` sits in the request folder and holds the planner's split of the request into stories. `fx spec check` reads it when it exists.

**The needs.** The needs of a request are the top-level list items of its `Scope` section: the lines that start with `- ` or `* ` at the first column. An indented line, a blank line or any other line continues the item before it. They are numbered `N-1`, `N-2`, ... in file order.

**The file.** Front matter: `format: 1` and `request: REQ-nnn` (the folder's name), nothing else. One section, `Stories`, required and non-blank. In it, one level-3 heading `### S-<n> — <title>` per story, numbered from 1 without a gap, at least one and at most eight (ADR-0056). Under each heading, three fields, one per line, each once:
- `Component: <id>`, a component of `project.yaml`.
- `Depends on: none` or `Depends on: S-a, S-b`, stories of the breakdown, with no cycle.
- `Needs: N-a, N-b`, at least one need of the request, none listed twice.

Every need of the request is listed by at least one story; a need that two stories list is no problem. A request with no list item in `Scope` has nothing to map and the breakdown is a problem.

```markdown
---
format: 1
request: REQ-010
---
## Stories
### S-1 — Double the input
Component: kernel
Depends on: none
Needs: N-1

### S-2 — Halve the input
Component: kernel
Depends on: S-1
Needs: N-1, N-2
```

## Architecture plan (from W2)

`architecture.md` in the request folder. Front matter: `format: 1` and `request: REQ-nnn` (the folder's name), nothing else. Level-2 sections, required, in this order, each with a non-blank line: `Modules`, `Interfaces`, `Data changes`, `Stories`, `Decisions`, `Risks`. `Data changes` and `Risks` may be the line `None.`.

- **Interfaces**: list items ``- `<name>` — <shape>`` (a signature, the fields of a record, an exit code, a file format); a name once; the single line `None.` when the plan adds none.
- **Stories**: one `### S-<n> — <title>` heading per planned story, numbered from 1 without a gap, one to eight. Under each, once each: `Component: <id>` (a component of `project.yaml`), `Depends on: none` or `Depends on: S-a, S-b`, `Interfaces: none` or `Interfaces: <name>, <name>` (names the `Interfaces` section defines), and `Predicted files:` followed by one to seven items `- <path>`: repository-relative, `/` separators, no `..`, no leading `/` or `./`, under the component's path.
- **Decisions**: items `- D-<n> — <choice> (cites: <ref>, <ref>)`, numbered from 1 without a gap, at least one, each citing at least one `ref`: a rule ID of `.factory/rules/`, an `ADR-<nnnn>` of the decisions folder (`paths.decisions` of `project.yaml`, else `docs/decisions`), or `P-<n>`, a proposal of the request.

```markdown
---
format: 1
request: REQ-030
---
## Modules
The kernel gains a plan parser.

## Interfaces
- `readPlan` — (text: string) => Plan

## Data changes
None.

## Stories
### S-1 — Read the plan
Component: kernel
Depends on: none
Interfaces: readPlan
Predicted files:
- packages/kernel/src/spec/architecture.ts

## Decisions
- D-1 — Read the plan with one pure function (cites: CODE-004, P-1)

## Risks
None.
```

**ADR proposal** — `adr/P-<n>.md`, one file per proposal, numbered from 1 without a gap. Front matter: `format: 1`, `id` equal to the file's stem, `title`. Sections `Context`, `Decision`, `Consequences`, required, in this order, non-blank. A proposal has no status and no date: it is a proposal because it sits in the request folder, and a human makes it an ADR by moving it into the decisions folder. A proposal that no decision cites is a problem.

```markdown
---
format: 1
id: P-1
title: One function reads the plan
---
## Context
The checker and the stage both read the plan.

## Decision
One pure function reads it.

## Consequences
The two share one parse.
```

## Dossier files

`dossier/` in the request folder holds the design dossier: `domain.md`, `decisions.md` and `questions.md` are required, `answers.md` is optional (no one has answered yet). Entries whose name starts with a dot are ignored; any other file is `DOSSIER_FILE_UNKNOWN`. Each file has front matter `format: 1` and `request: REQ-nnn` (the folder's name), nothing else, and its level-2 sections required and none other, none blank. A field line reads `<Name>: <value>`, once each.

- **`domain.md`**: sections, in this order, `Actors`, `Data`, `Business rules`, `Edge cases`, `Permissions`, `Volumes`. `Business rules` holds items `- R-<n> — <text>`, numbered from 1 without a gap; other lines are free text.
- **`decisions.md`**: one section, `Decisions`, with one `### D-<n> — <title>` heading per decision, numbered from 1 without a gap. Fields: `Decided by: user` or `factory`; `Cites: <ID>, <ID>` or `none` (rule IDs); `Why: <text>`; optionally `Question: Q-<n>`. `Decided by: user` needs a `Question` that `answers.md` answers.
- **`questions.md`**: one section, `Questions`, reading `None.` or holding one `### Q-<n> — <title>` heading per question, numbered from 1 without a gap. Fields, all required: `Question`, `Blocking: yes` or `no`, `Blocks`, `Recommended`, `Why`, `Rules: <ID>, <ID>` or `none`.
- **`answers.md`**: written by the kernel, never by the designer. One section, `Answers`, with one `### Q-<n>` heading per answered question, each once, naming a question of `questions.md`. Fields, both required: `Answer: <text>` and `Source: typed` or `recommended`.

```markdown
---
format: 1
request: REQ-010
---
## Actors
A maintainer.

## Data
The request folder.

## Business rules
- R-1 — A request has one dossier.

## Edge cases
A request with no scope.

## Permissions
Any maintainer.

## Volumes
One dossier per request.
```

```markdown
---
format: 1
request: REQ-010
---
## Decisions

### D-1 — Keep one dossier per request
Decided by: factory
Cites: CODE-002
Why: the request is the unit of design.
Question: Q-1
```

```markdown
---
format: 1
request: REQ-010
---
## Questions

### Q-1 — Who validates
Question: Who validates the dossier?
Blocking: no
Blocks: nothing
Recommended: the maintainer
Why: only a person validates
Rules: none
```

```markdown
---
format: 1
request: REQ-010
---
## Answers

### Q-1
Answer: the maintainer
Source: recommended
```

## Gate checklist

```yaml
format: 1
stage: specs                     # design | breakdown | architecture | specs | build | acceptance
target: REQ-002/S-2
items:
  - id: ac-verifiable
    state: covered
    anchor: .factory/requests/REQ-002/stories/S-2.md#AC-1
  - id: rules-listed
    state: missing
    reason: TST-004 does not exist yet
```

- **Anchor**: `<path>#<target>` where target is an ID (`AC-1`, `S-2`) or a heading slug (`behaviour`). Lowercase, spaces to `-`, punctuation removed.
- The gate script owns the list of item IDs required per stage; the agent fills it.

## Rule file

```markdown
---
format: 1
id: TST-001
kind: mandatory          # mandatory | default
check: "fx test-names"   # optional executable check (ADR-0022)
---
Every test names the full ID of the AC it proves at the start of its title.
```

## Screen keys of a component (`project.yaml`, REQ-066)

Two optional keys of a component of `.factory/project.yaml` say what it shows. They are read for a request of type `bug` with no `dossier/`.

- `has_screens`: `true` or `false`; any other value declares nothing. When every component of such a bug has `false` and neither the request nor an answer says otherwise, design is skipped.
- `screen_paths`: a list of globs, relative to the component, of its screens. Only its texts are read, and a value that is not a list declares no path. A story of such a bug that predicts a file under one of them is refused (`SCREEN_FILE_PREDICTED`).

## State records (L0–L2)

JSON Lines, append-only, eight kinds: `runs.jsonl`, `gates.jsonl`, `overrides.jsonl`, `steps.jsonl`, `amendments.jsonl` (`fx spec amend`), `corrections.jsonl` (`fx story correct`), `times.jsonl` and `questions.jsonl` (the question inbox). Today each kind is one file of `state/`; with REQ-084 the records of a request are in `state/<REQ-n>/<kind>.jsonl`, those whose target names no request (`factory`, or a wave `W<n>`) stay in `state/<kind>.jsonl`, and a `landed` record names its `commit` ([ADR-0074](../decisions/ADR-0074-one-state-folder-per-request.md)). Each record carries `at` (ISO time of the moment it is written), `level`, and the full ID of its target. `questions.jsonl` holds two kinds of line, told apart by a `record` key, `question` or `answer`; an answer names its question by `id` and carries no target. The other files hold one kind each and have no `record` key. Records are never rewritten; the current state of a story is the last record per target. The target `factory` names no request: the `context_tuned` records (ADR-0070) use it, and the "last record per target" rule applies to story steps only.

Two fields come from REQ-056:

- `tests`, in the `red`, `review_red` and accepted `ruling` records of `steps.jsonl`: `{ "fingerprint": "sha256:<64 hex digits>", "commit": "<full object name>" }`. The fingerprint covers the files under the component's `test/` folder, host tests left out, and the commit holds these files. It replaces `fingerprints`, one hash per test file; older records keep that field and stay valid.
- `actor`, `user` or `orchestrator`, in every new record of `overrides.jsonl`, `corrections.jsonl` and `amendments.jsonl`: who declared the decision with `FX_ACTOR`. It stands next to `by`, which is `git config user.name`. Older records may have none and stay valid.

One field comes from REQ-057: `warnings`, in a record of `gates.jsonl`, present only when not empty. It has the form of `problems` and never changes `result`.

One field comes from REQ-081: `reuse`, in the `build` record of `gates.jsonl` that a landing writes. It is `{ "reused": true, "checked_at", "identity" }` when the landing used the results of the last checks of the process, those of the green step, a fix round or an adoption (`checked_at` is when they ended, `identity` the sha256 of what they read), else `{ "reused": false, "differs" }`, where `differs` is the part of the content that changed, `none_kept` or `unreadable`. Nothing reads it to decide anything.

Two fields come from REQ-072, both present only when there is something to say:

- `rate_limit`, in a record of `runs.jsonl`: the usage windows that the engine reported during the run, a list of `{ "window", "utilization", "resets_at" }`. `utilization` and `resets_at` may be `null`. A run without the field says nothing about the limits: they are unknown, not absent.
- `closes`, in a record of `corrections.jsonl`: the id of the entry of the error ledger that the correction closes (`fx story correct --closes`).

One step comes from REQ-066: `design_skipped`, in `steps.jsonl`, when the breakdown gate lets a bug go on without design. Its `target` is the request, `reason` says why no screen changes, and `screen_source` says where that comes from: `request` (the `screens` key), `answer` (the user's answer to the screen question) or `component` (no component of the request has a screen). It is appended only when it differs from the last one of the request.

REQ-076 adds, in `steps.jsonl`, the steps `spec_correction` (a correction run of a refused specs stage: `round`, `stage`, `problems`) and `need_judged` (the verdict on the Need before the planner: `result`, `run_id`, `need`, the fingerprint of the text under `## Need`, and `problems` on a refusal), and the field `notes` of `spec_written` (the lines the writer added to `Notes`). In `questions.jsonl`, a question of the kernel has `agent: kernel`, a `stage` (`breakdown` or `specs`) and a `topic`, `need` or `correction`; the answer to a `need` question carries `actor: user`.

They are committed with each landing, on the integration branch (ADR-0062); `.factory/state/raw/` is git-ignored, has mode `0700`, and loses its files older than 30 days when an agent run starts.

## Scheduler files (from lot 2.11)

The files that `fx schedule` reads and writes (REQ-033).

`.factory/backlog.yaml` is written by hand and holds `format: 1`, `order` (the request IDs in the rank the person wants, first first) and `after` (a map from a request ID to the request IDs that must be delivered before it starts). An unknown ID, a duplicate in `order`, a cycle in `after` or an unsupported `format` is a problem and the scheduler starts nothing.

The key `scheduler.max_parallel` of `.factory/project.yaml` is the ceiling of units that run at once, an integer from 1 to 8; it defaults to 8, and is 1 when the value is invalid (REQ-086).

Below the ceiling, the measure of the machine holds new builds and acceptances only, with the reason `load <load> of <cores> cores` (the load of the last minute is at or above the cores), `memory` (Linux: `MemAvailable` under a tenth of `MemTotal`; macOS: `kern.memorystatus_vm_pressure_level` at 4) or `settling` (another build or acceptance started less than 60 s ago, or was chosen earlier in the same tick). With no command running and none chosen, none of the three holds. A command with `FX_MACHINE=skip` measures nothing. While the usage pause of any request is not over, no other request starts, at any stage: `quota until <time>`.

When the ceiling is above 1, every test command and agent run of the kernel, and every step of the preflight, gets `VITEST_MAX_WORKERS`: a third of the cores, rounded down, 1 at least. A value that the person set wins.

Four step records, in `steps.jsonl`, each with `at`, `level`, `target` and `step`:

- `scheduled`: the scheduler started a unit (`target` is the request or the story; `stage` names the stage).
- `schedule_ended`: a run of one request's stage ended; `stage`, `reason` and `exit` say how. The `reason` is one of `done` (the stage is complete), `no-progress` (it ended and nothing moved), `paused` (a usage limit; it waits), `cap` (a cap of `project.yaml` was reached), `failed` (the child failed or got stuck), `stopped` (the person asked for it with `fx schedule stop`) and `lost` (REQ-074: nobody saw the end of the child, or it failed just after the computer slept). `no-progress`, `cap` and `failed` block the request until a `schedule_resumed`. A `lost` stage is started again; a second `lost` end in a row of the same stage blocks the request, unless the record has the code `STAGE_PASSED` (the records show that the stage passed).
- `schedule_held`: `fx schedule hold` (`by` is `git config user.name`, `unknown` when empty; `reason` is optional). The request starts nothing more until a `schedule_resumed`.
- `schedule_resumed`: `fx schedule resume` on a held or blocked request (`by` as above).

The files under `.fx/scheduler/` are not committed and are created private (folder `0700`, files `0600`), without following a link:

- `.fx/scheduler/lease.json`: the lease of the running scheduler (`format`, `token`, `pid`, `host`, `startedAt`); it is renewed while the scheduler runs.
- `.fx/scheduler/stop`: the marker that `fx schedule stop` creates; the scheduler ends its children and its lease at its next wake-up and removes it.
- `.fx/scheduler/takeover`: held for the moment a scheduler takes over a stale lease; it is never broken.
- `.fx/scheduler/children.json`: the token and the children the scheduler started, so that the next scheduler finds those of a scheduler that died.
- `.fx/scheduler/commands/<pid>.json`: one file for each guarded command that runs (`pid`, `startedAt`, `command`, `scheduled`); the scheduler waits for the ones with `scheduled` false.

## Playbook file (from W1)

One file per agent, `packages/kernel/playbooks/<agent>.md`, engine-independent (ADR-0057). Front matter declares the agent (design section 02); the body is the instructions passed to the engine, without the front matter.

```markdown
---
format: 1
agent: test-author          # equals the file name
stage: build                # design | breakdown | architecture | specs | build | acceptance
tier: standard              # frontier | standard | small
effort: medium              # low | medium | high | xhigh | max; default, overridden by project.yaml agents.<agent>.effort (ADR-0063)
capabilities: [tool_calls]  # what the model must support
tools: [Read, Glob, Grep, Bash, Write, Edit]
fallback: []                # ordered model IDs (ADR-0026); empty until W3
data_ceiling: internal      # public | internal | confidential | restricted (ADR-0027)
---
## Mission
## Inputs
## Steps
## Outputs
## Never
```

Required sections, in this order: `Mission`, `Inputs`, `Steps`, `Outputs`, `Never`. Other `##` sections may follow them.

### An order between two actions

An order between two actions of an agent is guaranteed by code, never by a sentence of a playbook or of a prompt. A model may ask for two calls in one message although the second depends on the first: the second is then refused, or judges what was not read, and the run still ends on a success. Two ways hold:

- **The second input comes late**: the script gives it only once the first action is recorded. The reviewer of a pull request gets the description of the author after it wrote its guarantees.
- **The result is checked**: the script reads the event log or the file after the run, and refuses what the order did not produce. The review of a story over the limit of its prompt needs the reading of each file left out (`REVIEW_UNREAD`).

A call that only names a file counts when the log holds its result, without an error. What a call displayed counts for the file that it opened, never for another file that holds the same line. `fx review check` is wider on both points: a changed line of the pull request counts whatever call gave it back, one that ended on an error included, since `cat a b` shows `a` when `b` is absent. A test of such an order has two cases: two calls in one message, and a refused call before the success. The sentence may stay: it helps the agent, it proves nothing.

## Agent output files (from W1, ADR-0064)

A structured output is one YAML file under `.fx/` in the agent's working folder (git-ignored). The script reads it after the run, validates it, records it, and deletes it. Every file carries `format: 1`; unknown keys are refused.

**Dispute** — `.fx/dispute.yaml`, written by the developer when a protected test contradicts its AC (ADR-0011 point 6):

```yaml
format: 1
test: packages/kernel/test/unit/story/retry.test.ts   # file of the disputed test
title: "REQ-006/S-2/AC-1 plans the records"           # full title of the disputed test
criterion: REQ-006/S-2/AC-1                           # the AC the test claims to prove
claim: The AC expects the reason trimmed; the test expects it unchanged.
evidence: |                                            # story test output that shows it
  expected "  playbook fixed " to be "playbook fixed"
```

**Ruling** — `.fx/ruling.yaml`, written by the test author on a dispute. On `accepted` it also fixes the test in the same run.

```yaml
format: 1
verdict: accepted          # accepted | rejected
reason: The AC says the reason is trimmed; the test was wrong.
```

**Review** — `.fx/review.yaml`, written by the reviewer. At most 8 findings, most severe first; an empty list when nothing was found.

```yaml
format: 1
findings:
  - title: Retry accepts a reason of spaces only   # one line, at most 1000 characters
    detail: |                           # optional, at most 2000 characters: why it is wrong, what is expected
      The reason is not trimmed before its length is checked; 10 spaces must be refused.
    severity: high                      # high | medium | low
    criterion: REQ-006/S-2/AC-2         # the AC the bug breaks, and/or
    rule: CODE-002                      # the rule it breaks
    proof:
      command: node packages/kernel/src/cli/main.ts story retry REQ-006/S-1 --reason "          "
      output: |                         # what the reviewer saw; the command exits non-zero while the bug exists
        retry REQ-006/S-1: done (defect cleared)
```

**Verdict** — `.fx/verdict.yaml`, written by the verifier on a gate (layer 3, ADR-0001). One entry per semantic item of the stage.

```yaml
format: 1
items:
  - id: ac-verifiable
    verdict: refuse            # pass | refuse
    reason: AC-3 has no observable result.   # required on refuse
```

**Diagnosis** — `.fx/diagnosis.yaml`, written by the verifier before a story stops with a defect (ADR-0042).

```yaml
format: 1
cause: test                    # test | code | spec | environment
summary: The test author named AC-2 in no test title because AC-2 is a duplicate of AC-1.
recommendation: Merge AC-1 and AC-2 in the story, then retry.
```

**Question** — `.fx/question.yaml`, written by any build agent that cannot go on without a human answer (ADR-0020).

```yaml
format: 1
question: Should an empty pricing table be a warning or an error?
blocks: REQ-005/S-2/AC-3       # the AC or rule ID that cannot be met without the answer
recommended: A warning, as for an invalid table.
why: REQ-005 notes treat an invalid table as a warning.
```
