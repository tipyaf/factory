# Map of the specs stage

- **Purpose**: a read-only map of what the specs stage consists of today — the `fx spec check`, `fx spec amend` and `fx gate specs` commands, the specs verifier agent, the `specs-S-n.yaml` checklists, the state records a specs gate writes, and the cost of specs gate runs — prepared as input for lot 2.7 (the specs stage: spec writer agent, request-level specs gate, specs gates going stale when `request.md` changes, amending a landed story's Notes; [03-waves.md](../bootstrap/03-waves.md) line 83). Data only: no recommendation, no design.
- **Data as of `origin/main` commit `68be718`** (2026-12-12), verified with `git rev-parse --short origin/main` (appendix). Every `file:line` below was read at that commit; every figure comes from a command listed in the [appendix](#appendix--commands).
- The code that **assumes a story target** (target regexes, checklist paths, gate stages, state record fields, CLI usage lines) is mapped in [request-target-map.md](request-target-map.md); this document does not repeat that table.

## 1. The stage in one paragraph

Today the specs stage has no agent of its own in the kernel code. Writing a request's stories and its `specs-S-n.yaml` checklists is done outside the loop (the [spec-writer playbook](../../packages/kernel/playbooks/spec-writer.md) exists and [project.yaml](../../.factory/project.yaml) configures the agent, but no file under `packages/kernel/src/` references it — section 6). The stage is served by three commands — `fx spec check`, `fx spec amend` and `fx gate specs` — plus one agent: the **verifier**, which at gate layer 3 judges the two semantic items of a specs gate (`behaviour-described`, `ac-verifiable`) and writes `.fx/verdict.yaml`. The kernel has two gate stages, `specs` and `build` (`STAGES = ["specs", "build"]`, [required-items.ts:2](../../packages/kernel/src/gate/required-items.ts)); later waves add design, breakdown, architecture, acceptance (the comment at [required-items.ts:1](../../packages/kernel/src/gate/required-items.ts)). The story loop consumes the specs gate only as a precondition: `fx story start` refuses a story whose specs gate is not passing and valid ([start.ts:37-41](../../packages/kernel/src/loop/start.ts), [workspace.ts:39-48](../../packages/kernel/src/story/workspace.ts)).

## 2. `fx spec check`

- **Entry point**: `specCommand` in [spec-check.ts:43-74](../../packages/kernel/src/cli/commands/spec-check.ts), registered in the CLI registry at [commands.ts:14](../../packages/kernel/src/cli/commands.ts); the `check` action is dispatched at [spec-check.ts:48-52](../../packages/kernel/src/cli/commands/spec-check.ts). Usage line ([spec-check.ts:9](../../packages/kernel/src/cli/commands/spec-check.ts), printed verbatim by `node packages/kernel/src/cli/main.ts spec --help`, which exits 2):

  ```
  usage: fx spec check [request-folder]
         fx spec amend <REQ-nnn/S-n> --reason "<text>"
  ```

- **Calls**: it finds the factory root with `findFactoryRoot` ([spec-check.ts:54](../../packages/kernel/src/cli/commands/spec-check.ts) → [project.ts:30-38](../../packages/kernel/src/spec/project.ts)), then runs `checkProjectSpecs(root, folder, nodeFs)` ([spec-check.ts:64](../../packages/kernel/src/cli/commands/spec-check.ts) → [check.ts:34-101](../../packages/kernel/src/spec/check.ts)). With no folder argument it checks every request under `.factory/requests/` ([check.ts:78-82](../../packages/kernel/src/spec/check.ts)); with one, only that folder.
- **What `checkProjectSpecs` checks**: `.factory/project.yaml` components ([check.ts:43-54](../../packages/kernel/src/spec/check.ts) → `readProjectComponents`, [project.ts:13-27](../../packages/kernel/src/spec/project.ts)); every rule file ([check.ts:56-64](../../packages/kernel/src/spec/check.ts) → `checkRuleSource`, [rules.ts:38](../../packages/kernel/src/spec/rules.ts)); every component playbook when no request folder is given ([check.ts:66-76](../../packages/kernel/src/spec/check.ts) → `checkPlaybook`, [playbook.ts:53-75](../../packages/kernel/src/spec/playbook.ts)); and each request folder: `request.md` ([check.ts:84-89](../../packages/kernel/src/spec/check.ts)), every story file, and the references between them ([check.ts:90-98](../../packages/kernel/src/spec/check.ts) → `checkRequestSpecs`, [references.ts:73-113](../../packages/kernel/src/spec/references.ts)), which calls `checkRequestSource` ([request.ts:79-96](../../packages/kernel/src/spec/request.ts): front matter keys [request.ts:19](../../packages/kernel/src/spec/request.ts), sections [request.ts:20](../../packages/kernel/src/spec/request.ts), the `Stories` list against the files [request.ts:53-76](../../packages/kernel/src/spec/request.ts)), `checkStorySource` ([story.ts:108-131](../../packages/kernel/src/spec/story.ts): keys [story.ts:19-23](../../packages/kernel/src/spec/story.ts), acceptance criteria via `checkAcceptanceSection`, [acceptance.ts:110-140](../../packages/kernel/src/spec/acceptance.ts), which gives `AC_STRUCTURE` at [acceptance.ts:86](../../packages/kernel/src/spec/acceptance.ts) and [acceptance.ts:102](../../packages/kernel/src/spec/acceptance.ts)), unknown rules/components/stories ([references.ts:94-101](../../packages/kernel/src/spec/references.ts)) and dependency cycles ([references.ts:41-67](../../packages/kernel/src/spec/references.ts), `DEPENDENCY_CYCLE` at [references.ts:108-111](../../packages/kernel/src/spec/references.ts)). Spec text parsing is `parseSpecText` ([read.ts:67-106](../../packages/kernel/src/spec/read.ts)).
- **Output and exit codes**: problems as `path:line code message` lines plus a total, or one JSON document with `--json` ([spec-check.ts:66-71](../../packages/kernel/src/cli/commands/spec-check.ts)); exit 0 when no problem, 1 when there is one, 2 on usage ([registry.ts:15](../../packages/kernel/src/cli/registry.ts)).

## 3. `fx spec amend`

- **Entry point**: the `amend` action of the same command ([spec-check.ts:47](../../packages/kernel/src/cli/commands/spec-check.ts) dispatch, [spec-check.ts:11-40](../../packages/kernel/src/cli/commands/spec-check.ts) `amend`), which validates the target against the story-target regex `TARGET` ([checklist.ts:6](../../packages/kernel/src/gate/checklist.ts), tested at [spec-check.ts:16](../../packages/kernel/src/cli/commands/spec-check.ts)) and calls `amendSpec` ([spec-check.ts:25](../../packages/kernel/src/cli/commands/spec-check.ts) → [amend.ts:73-100](../../packages/kernel/src/loop/amend.ts)).
- **Steps of `amendSpec`**:
  1. The amended files: the working tree's changed files under `.factory/requests/<request>/`, with `build` checklists left out (`amendedFiles`, [amend.ts:34-37](../../packages/kernel/src/story/amend.ts), the exclusion regex at [amend.ts:10](../../packages/kernel/src/story/amend.ts); changed files from `changedFiles`, [worktree.ts:7](../../packages/kernel/src/loop/worktree.ts), called at [amend.ts:76](../../packages/kernel/src/loop/amend.ts)). Input check: at least one amended file (`AMEND_NOTHING`) and a reason of at least 10 characters (`AMEND_REASON`) — `checkAmendInput`, [amend.ts:40-45](../../packages/kernel/src/story/amend.ts), constants at [amend.ts:10-11](../../packages/kernel/src/story/amend.ts).
  2. `checkProjectSpecs` on the request folder ([amend.ts:80](../../packages/kernel/src/loop/amend.ts)).
  3. The re-gated targets: the target story, then every story whose `depends_on` reaches it directly or transitively, in story number order (`amendTargets`, [amend.ts:18-31](../../packages/kernel/src/story/amend.ts); the story list with their dependencies is read at [amend.ts:33-43](../../packages/kernel/src/loop/amend.ts)).
  4. Each target is re-gated at stage `specs` through `recordGate` ([amend.ts:86](../../packages/kernel/src/loop/amend.ts) → [gate.ts:142-157](../../packages/kernel/src/cli/commands/gate.ts)); a missing checklist becomes `CHECKLIST_MISSING` ([amend.ts:87](../../packages/kernel/src/loop/amend.ts)).
  5. Acceptance: no problem and every target's gate passed (`amendAccepted`, [amend.ts:54-56](../../packages/kernel/src/story/amend.ts), decided at [amend.ts:90-92](../../packages/kernel/src/loop/amend.ts)).
  6. On acceptance, the amended files and every `.factory/state/*.jsonl` are committed on the integration branch `fx/<request>/integration` through a temporary index, without touching the main checkout's working tree (`commitAmendment`, [amend.ts:46-70](../../packages/kernel/src/loop/amend.ts); the parent is the existing integration ref, else the project's main branch, [amend.ts:47-49](../../packages/kernel/src/loop/amend.ts); the commit message is `spec(<target>): amend`, [amend.ts:65](../../packages/kernel/src/loop/amend.ts)).
  7. An amendment record is appended to `.factory/state/amendments.jsonl` (`AMENDMENTS_FILE`, [amend.ts:16](../../packages/kernel/src/loop/amend.ts), written at [amend.ts:98](../../packages/kernel/src/loop/amend.ts)) with `at`, `level`, `target`, `by` (the git user), `reason`, `files` and `regated`.
- **Output**: the problems, the re-gate results and the last line `amended <target>: <n> files, re-gated <targets>`, or one JSON document with `--json` ([spec-check.ts:26-38](../../packages/kernel/src/cli/commands/spec-check.ts)).
- **Records today**: 5 amendments, all `REQ-017` (section 7.4).

## 4. `fx gate specs`

- **Entry point**: `gateCommand` ([gate.ts:182-194](../../packages/kernel/src/cli/commands/gate.ts)), registered at [commands.ts:16](../../packages/kernel/src/cli/commands.ts). Usage (printed verbatim by `node packages/kernel/src/cli/main.ts gate --help`, exit 2, [gate.ts:21-26](../../packages/kernel/src/cli/commands/gate.ts)):

  ```
  usage: fx gate <stage> <REQ-nnn/S-n>
         fx gate status <REQ-nnn/S-n>
         fx gate override <stage> <REQ-nnn/S-n> --reason "<text>" --cause code|test|spec|environment|kernel
  ```

  The stage is accepted when it is in `STAGES` (`isStage`, [required-items.ts:17-19](../../packages/kernel/src/gate/required-items.ts)); the target against `TARGET` ([checklist.ts:6](../../packages/kernel/src/gate/checklist.ts), tested at [gate.ts:188](../../packages/kernel/src/cli/commands/gate.ts)).
- **Call chain**: `gate()` ([gate.ts:159-179](../../packages/kernel/src/cli/commands/gate.ts)) → `recordGate(root, stage, target)` ([gate.ts:142-157](../../packages/kernel/src/cli/commands/gate.ts)) → `runGate` ([run.ts:81-135](../../packages/kernel/src/gate/run.ts)) for layers 1–2, then `verify` ([gate.ts:111-139](../../packages/kernel/src/cli/commands/gate.ts)) for layer 3; the record is appended to `.factory/state/gates.jsonl` ([gate.ts:155](../../packages/kernel/src/cli/commands/gate.ts) → [records.ts:5](../../packages/kernel/src/state/records.ts), [records.ts:60-63](../../packages/kernel/src/state/records.ts)).
- **Layer 1 — spec checks**: `checkProjectSpecs` on the request folder ([run.ts:91](../../packages/kernel/src/gate/run.ts)), the same checks as `fx spec check` (section 2).
- **Layer 2 — the checklist**: the checklist file is `.factory/requests/<request>/checklists/<stage>-S-<n>.yaml` ([run.ts:84-85](../../packages/kernel/src/gate/run.ts)); a missing file ends the run with `missing-checklist` and no record ([run.ts:88](../../packages/kernel/src/gate/run.ts), reported at [gate.ts:167-169](../../packages/kernel/src/cli/commands/gate.ts)). The text is parsed by `checkChecklistText` ([checklist.ts:76-135](../../packages/kernel/src/gate/checklist.ts)); a checklist whose `stage`/`target` differ from the command's is `CHECKLIST_MISMATCH` ([run.ts:97-100](../../packages/kernel/src/gate/run.ts)); every item `anchor` is resolved with `resolveAnchor` ([run.ts:101-107](../../packages/kernel/src/gate/run.ts) → [anchor.ts:41-57](../../packages/kernel/src/gate/anchor.ts)); the earlier stages of the same target are checked (`earlierStages`, [run.ts:42-54](../../packages/kernel/src/gate/run.ts): `STAGE_NOT_PASSED` when an earlier stage has no passing gate, else its record's fingerprints are re-checked, [run.ts:50](../../packages/kernel/src/gate/run.ts)); and only at stage `specs`, a story that predicts a decision file without a `unit` AC is a problem (`decisionProblem`, [run.ts:56-75](../../packages/kernel/src/gate/run.ts) and [run.ts:113-116](../../packages/kernel/src/gate/run.ts) → `decisionWithoutUnit`, [decisions.ts:14-20](../../packages/kernel/src/gate/decisions.ts), `SPEC_DECISION_NO_UNIT`; the component's `business_logic` globs come from `readLoopConfig`, [config.ts:49-79](../../packages/kernel/src/story/config.ts)).
- **The record**: `at`, `level`, `stage`, `target`, `result` (pass when no problem), `problems`, `fingerprints` of the upstream files ([run.ts:117-133](../../packages/kernel/src/gate/run.ts); `upstreamSet` at [fingerprint.ts:27-37](../../packages/kernel/src/gate/fingerprint.ts)), `overridden: false`.
- **Layer 3 — the verifier**: runs only when layers 1–2 passed, the stage has semantic items and the stage is listed in `gates.verify` of `project.yaml` ([gate.ts:114](../../packages/kernel/src/cli/commands/gate.ts); `readGateVerify`, [config.ts:38-44](../../packages/kernel/src/story/config.ts); [project.yaml:37-38](../../.factory/project.yaml) sets `verify: [specs]`). Section 5 describes it.
- **`fx gate status`** ([gate.ts:43-57](../../packages/kernel/src/cli/commands/gate.ts)): for each stage, the latest record counts as valid only when it passed and its fingerprints still match the files (`gateStatus`, [run.ts:138-151](../../packages/kernel/src/gate/run.ts) → `checkGateRecord`, [fingerprint.ts:62-64](../../packages/kernel/src/gate/fingerprint.ts)); otherwise `no valid gate`.
- **`fx gate override`** ([gate.ts:72-101](../../packages/kernel/src/cli/commands/gate.ts) → `planOverride`, [override.ts:43-62](../../packages/kernel/src/gate/override.ts)): appends an override record and a gate record with `result: "pass"`, `overridden: true` ([gate.ts:96-97](../../packages/kernel/src/cli/commands/gate.ts)); the reason needs 10 characters ([override.ts:8](../../packages/kernel/src/gate/override.ts), [override.ts:52-54](../../packages/kernel/src/gate/override.ts)) and the cause one of the five values ([override.ts:10](../../packages/kernel/src/gate/override.ts)). `fx story retry` writes the same kind of records at stage `build` only ([retry.ts:38-39](../../packages/kernel/src/story/retry.ts), [run.ts:128-145](../../packages/kernel/src/loop/run.ts)).

## 5. The specs verifier agent

- **When and for what**: it judges the semantic items of a gate that passed layers 1–2 ([gate.ts:111-139](../../packages/kernel/src/cli/commands/gate.ts)). For `specs` the items are `behaviour-described` and `ac-verifiable` (`SEMANTIC_ITEMS`, [required-items.ts:12-15](../../packages/kernel/src/gate/required-items.ts)); `build` has none ([required-items.ts:14](../../packages/kernel/src/gate/required-items.ts)). It is reached only through `fx gate specs` (or `fx spec amend`'s re-gates): the stage must be in `gates.verify` ([project.yaml:37-38](../../.factory/project.yaml)).
- **What it receives** (the prompt, assembled at [gate.ts:115-128](../../packages/kernel/src/cli/commands/gate.ts)):
  - the target, the story path and the story text;
  - the cited rules' texts: the story front matter's `rules` ([gate.ts:120-123](../../packages/kernel/src/cli/commands/gate.ts)), read from `.factory/rules/<id>.md`;
  - the items to judge ([gate.ts:112](../../packages/kernel/src/cli/commands/gate.ts));
  - the checklist text ([gate.ts:119](../../packages/kernel/src/cli/commands/gate.ts)).
  The prompt itself is `verdictPrompt` ([prompts.ts:304-328](../../packages/kernel/src/story/prompts.ts)): it tells the agent to write `.fx/verdict.yaml` with `format: 1` and one entry per item ([prompts.ts:306-312](../../packages/kernel/src/story/prompts.ts)), lists the items ([prompts.ts:314-316](../../packages/kernel/src/story/prompts.ts)), and adds a rule block for `ac-verifiable`: `fail-before-code` for a normal story ([prompts.ts:288-296](../../packages/kernel/src/story/prompts.ts)) or `hold-on-current-code` for a `kind: tests` story ([prompts.ts:278-286](../../packages/kernel/src/story/prompts.ts), the kind test at [prompts.ts:298-301](../../packages/kernel/src/story/prompts.ts), the choice at [prompts.ts:318](../../packages/kernel/src/story/prompts.ts)); then the story, the rules and the checklist ([prompts.ts:319-327](../../packages/kernel/src/story/prompts.ts)).
- **Its playbook**: [verifier.md](../../packages/kernel/playbooks/verifier.md) — front matter `agent: verifier`, `stage: build`, `tier: frontier`, `effort: high` ([verifier.md:1-11](../../packages/kernel/playbooks/verifier.md)); it states the two verdict rules ([verifier.md:27-28](../../packages/kernel/playbooks/verifier.md)) and the output file ([verifier.md:30-32](../../packages/kernel/playbooks/verifier.md)). It is loaded with `loadPlaybook("verifier", ...)` ([gate.ts:124](../../packages/kernel/src/cli/commands/gate.ts) → [red.ts:32-38](../../packages/kernel/src/loop/red.ts); the file path pattern is [red.ts:25-27](../../packages/kernel/src/loop/red.ts)) and checked by `checkPlaybook` ([playbook.ts:53-75](../../packages/kernel/src/spec/playbook.ts)); an invalid playbook fails the gate with `VERDICT_INVALID` ([gate.ts:125](../../packages/kernel/src/cli/commands/gate.ts)).
- **Model and effort**: `agents.verifier` is `claude-opus-5-5` at effort `high` ([project.yaml:25](../../.factory/project.yaml); `readAgentSettings`, [config.ts:154-179](../../packages/kernel/src/story/config.ts)); the project setting wins over the playbook header's effort (`resolveAgentSettings`, [config.ts:194-199](../../packages/kernel/src/story/config.ts)).
- **How it runs**: `runAgent` ([claude-code.ts:130-160](../../packages/kernel/src/engine/claude-code.ts)) spawns headless Claude Code (`buildInvocation`, [claude-code.ts:53-84](../../packages/kernel/src/engine/claude-code.ts)): `-p --output-format stream-json --verbose --permission-mode dontAsk --settings … --append-system-prompt <playbook body> --strict-mcp-config --setting-sources project --model … --effort …`, the prompt on stdin ([claude-code.ts:81](../../packages/kernel/src/engine/claude-code.ts)); the engine version is pinned to `2.1.307` ([claude-code.ts:109-127](../../packages/kernel/src/engine/claude-code.ts), [package.json:22-24](../../packages/kernel/package.json)). The call for a gate ([gate.ts:129](../../packages/kernel/src/cli/commands/gate.ts)) runs in the **main checkout** (`workdir: root`), with `.fx/verdict.yaml` as its only writable path and nothing read-only, attempt 1, step `verify`, agent `verifier`; no retry follows a failed verdict. Cost caps are checked before the run ([claude-code.ts:135-136](../../packages/kernel/src/engine/claude-code.ts); `cost_caps` at [project.yaml:30-32](../../.factory/project.yaml)).
- **Its verdict file**: `.fx/verdict.yaml` ([gate.ts:103](../../packages/kernel/src/cli/commands/gate.ts)), deleted before the run ([gate.ts:127](../../packages/kernel/src/cli/commands/gate.ts)) and again after reading it ([gate.ts:131](../../packages/kernel/src/cli/commands/gate.ts)); the folder is git-ignored ([.gitignore:6](../../.gitignore)). The format is documented in [02-spec-format.md:192-200](../bootstrap/02-spec-format.md).
- **How the verdict is read and applied**: `readVerdict` ([verdict.ts:26-62](../../packages/kernel/src/gate/verdict.ts)) requires `format: 1`, one entry per item, `verdict` `pass` or `refuse`, and a non-empty `reason` on a refusal; anything else is `VERDICT_INVALID` ([verdict.ts:17-19](../../packages/kernel/src/gate/verdict.ts)). A run that did not run, or that wrote no verdict, fails the record with `VERDICT_INVALID` ([gate.ts:132-133](../../packages/kernel/src/cli/commands/gate.ts)). `applyVerdict` ([verdict.ts:70-79](../../packages/kernel/src/gate/verdict.ts)) turns each refusal into a `VERIFIER_REFUSED` problem on the story file ([verdict.ts:64-67](../../packages/kernel/src/gate/verdict.ts)) and fails the record; the record carries the verifier's judgement as `verifier: { run_id, items }` ([verdict.ts:78](../../packages/kernel/src/gate/verdict.ts), field type at [records.ts:26](../../packages/kernel/src/state/records.ts)).

## 6. The checklist `specs-S-n.yaml`

- **Path**: `.factory/requests/<request>/checklists/specs-S-<n>.yaml` ([run.ts:84-85](../../packages/kernel/src/gate/run.ts); layout in [02-spec-format.md:18](../bootstrap/02-spec-format.md)). Example: [REQ-012/checklists/specs-S-1.yaml](../../.factory/requests/REQ-012/checklists/specs-S-1.yaml) — `format: 1`, `stage: specs`, `target: REQ-012/S-1`, and the four items each `state: covered` with an anchor into the story file.
- **Fields, per the parser** `checkChecklistText` ([checklist.ts:76-135](../../packages/kernel/src/gate/checklist.ts)):
  - top-level keys exactly `format`, `stage`, `target`, `items` ([checklist.ts:30](../../packages/kernel/src/gate/checklist.ts)); missing keys are `KEY_MISSING` ([checklist.ts:95](../../packages/kernel/src/gate/checklist.ts)), unknown keys `UNKNOWN_KEY` ([checklist.ts:96-98](../../packages/kernel/src/gate/checklist.ts));
  - `format` must be 1 ([checklist.ts:99-101](../../packages/kernel/src/gate/checklist.ts)); `stage` must be a gate stage ([checklist.ts:102-105](../../packages/kernel/src/gate/checklist.ts)); `target` must match the story-target regex ([checklist.ts:106-109](../../packages/kernel/src/gate/checklist.ts));
  - each item has keys from `id`, `state`, `anchor`, `reason` ([checklist.ts:31](../../packages/kernel/src/gate/checklist.ts)); `state` is `covered` (then an `anchor` is required, [checklist.ts:47-51](../../packages/kernel/src/gate/checklist.ts)) or `missing` (then a `reason` is required, [checklist.ts:52-55](../../packages/kernel/src/gate/checklist.ts));
  - the item ids are compared with the stage's required list ([checklist.ts:60-73](../../packages/kernel/src/gate/checklist.ts)): for `specs`, `behaviour-described`, `ac-verifiable`, `rules-listed`, `files-predicted` ([required-items.ts:7](../../packages/kernel/src/gate/required-items.ts)) — a duplicate is `CHECKLIST_ITEM_DUPLICATE` ([checklist.ts:65](../../packages/kernel/src/gate/checklist.ts)), an unrequired id `CHECKLIST_ITEM_UNKNOWN` ([checklist.ts:66](../../packages/kernel/src/gate/checklist.ts)), a required id absent `CHECKLIST_ITEM_MISSING` ([checklist.ts:70](../../packages/kernel/src/gate/checklist.ts));
  - any item with `state: missing` is the problem `ITEM_NOT_COVERED` ([checklist.ts:129-131](../../packages/kernel/src/gate/checklist.ts)), so a `missing` item fails the gate.
- **Anchors**: `<path>#<target>` where the target is an `AC-<n>` heading, the front matter `id`, or a heading slug ([anchor.ts:24-38](../../packages/kernel/src/gate/anchor.ts)); an anchor outside the repository, a missing file or a missing target are `ANCHOR_OUTSIDE_REPO`, `ANCHOR_FILE_MISSING`, `ANCHOR_TARGET_MISSING` ([anchor.ts:41-57](../../packages/kernel/src/gate/anchor.ts)).
- **Today**: 92 `specs-S-n.yaml` files under `.factory/requests/*/checklists/`, in 16 requests (appendix); every one of the 92 carries exactly the four required items (appendix). There are **no** request-level checklists (`checklists/<stage>.yaml` without `-S-<n>`): 0 files (appendix); [02-spec-format.md:19](../bootstrap/02-spec-format.md) lists them as "from W2".

## 7. What the state records hold for a specs gate

All records are JSON Lines, append-only, never rewritten ([records.ts:59-63](../../packages/kernel/src/state/records.ts)); each carries `at`, `level` and the full target ([02-spec-format.md:122-126](../bootstrap/02-spec-format.md)).

### 7.1 `gates.jsonl` — one `GateRecord` per gate run

- File constant and writer: [records.ts:5](../../packages/kernel/src/state/records.ts), [records.ts:60-63](../../packages/kernel/src/state/records.ts); the specs gate record is appended at [gate.ts:155](../../packages/kernel/src/cli/commands/gate.ts).
- Fields ([records.ts:16-27](../../packages/kernel/src/state/records.ts)): `at`, `level`, `stage`, `target`, `result` (`pass`/`fail`), `problems` (each `{path, line, code, message}`), `fingerprints` (repository-relative path → `sha256:<hex>` of the file text, [fingerprint.ts:21-24](../../packages/kernel/src/gate/fingerprint.ts)), `overridden`, and `verifier` (only when layer 3 ran: `{run_id, items}` with one `{id, verdict, reason?}` per semantic item).
- **The upstream set of a specs record** ([fingerprint.ts:27-37](../../packages/kernel/src/gate/fingerprint.ts)): the request's `request.md` ([fingerprint.ts:30](../../packages/kernel/src/gate/fingerprint.ts)), the story file, every `depends_on` story, every cited rule, and the file part of every checklist anchor. All 133 specs records in `gates.jsonl` fingerprint the request's `request.md` (appendix).

### 7.2 Staleness when `request.md` changes

No record is written when a file changes; staleness is derived on every read by re-fingerprinting the recorded files: `checkGateRecord` → `compareUpstream` gives `UPSTREAM_CHANGED` ("changed after the gate" / "was deleted after the gate") for each recorded file that differs or is gone ([fingerprint.ts:49-64](../../packages/kernel/src/gate/fingerprint.ts)). Three consumers see it:

1. `fx gate status`: a record whose fingerprints changed is not valid — `no valid gate` ([run.ts:138-151](../../packages/kernel/src/gate/run.ts), [gate.ts:50-53](../../packages/kernel/src/cli/commands/gate.ts)).
2. `fx story start`: `gateStatus` must return a non-null `specs` stage, else the story cannot start — `GATE_NOT_PASSED` "<target> has no passing specs gate" ([start.ts:37-41](../../packages/kernel/src/loop/start.ts), [workspace.ts:39-48](../../packages/kernel/src/story/workspace.ts)).
3. The `build` gate of the same target: its earlier-stage check re-checks the latest passing specs record's fingerprints ([run.ts:42-54](../../packages/kernel/src/gate/run.ts)), so a changed `request.md` fails the build gate with `UPSTREAM_CHANGED`.

The only command that repairs a specs gate is `fx spec amend` (section 3, re-gates at [amend.ts:85-89](../../packages/kernel/src/loop/amend.ts)) or a manual `fx gate specs` re-run; nothing else writes a record when the files change.

### 7.3 `overrides.jsonl` — human overrides

`OverrideRecord` ([records.ts:33-43](../../packages/kernel/src/state/records.ts)); written by `fx gate override` ([gate.ts:96](../../packages/kernel/src/cli/commands/gate.ts)) and `fx story retry` ([run.ts:143-144](../../packages/kernel/src/loop/run.ts), stage `build` only, [retry.ts:38](../../packages/kernel/src/story/retry.ts)). Today: 16 records, all at stage `build`, none at `specs`, and none carries the `cause` field (appendix).

### 7.4 `amendments.jsonl` — `fx spec amend` records

One record per amendment ([amend.ts:98](../../packages/kernel/src/loop/amend.ts)): `at`, `level`, `target`, `by`, `reason`, `files`, `regated`. Today: 5 records, all `REQ-017` (appendix). Four were written before those stories landed (2026-12-12T08:49-08:52Z, landing at 08:53-08:59Z); the fifth reworded `REQ-017/S-4`'s AC-1 after it had landed (13:30:38Z, landing at 08:59:02Z) (appendix).

### 7.5 `runs.jsonl` — the verifier run of a specs gate

`RunRecord` ([record.ts:30-51](../../packages/kernel/src/measure/record.ts)) appended by `recordRun` ([runs.ts:25-37](../../packages/kernel/src/state/runs.ts)); the specs gate's verifier run is recorded with `step: "verify"`, `agent: "verifier"`, `attempt: 1` ([gate.ts:129](../../packages/kernel/src/cli/commands/gate.ts)). Its raw engine output is written under `.factory/state/raw/` ([record.ts:5](../../packages/kernel/src/measure/record.ts), [claude-code.ts:141-143](../../packages/kernel/src/engine/claude-code.ts)), which is git-ignored ([.gitignore:5](../../.gitignore)) and not committed.

### 7.6 `steps.jsonl` — nothing for the specs gate

`StepName` has no specs step ([steps.ts:5](../../packages/kernel/src/story/steps.ts)); the specs gate is not part of the story loop, and the loop reads the gate records only through `gateStatus` ([start.ts:37-41](../../packages/kernel/src/loop/start.ts)). Today: 405 records, no record with a specs-related step (appendix).

## 8. Costs of specs gate runs (`runs.jsonl`, REQ-012 onward)

A "specs gate run" in `runs.jsonl` is a run with `step: "verify"`: the verifier run of gate layer 3. Layers 1–2 are local code and spawn no agent, so this is the only agent-run record a `fx gate specs` invocation can produce. All 67 such runs have `agent: "verifier"` (appendix); the earliest is `REQ-015/S-1` at 2026-12-09T14:25:25Z, the latest `REQ-022/S-4` at 2026-12-12T17:45:49Z. Costs are `cost_computed` (notional, subscription login at list prices, as in run-costs.md (removed in lean mode, see git history)); over the 67 runs `cost_reported` (the engine's figure) and `cost_computed` (computed from the tokens and the price table) differ by at most 4e-7 USD — `cost_computed` is the token price rounded to 6 decimals ([pricing.ts:105](../../packages/kernel/src/measure/pricing.ts)) (appendix). USD figures are given to 4 decimals; durations are `duration_ms` in seconds.

| Request | specs gate records | verify runs | success | error | cost USD | mean USD/run | median duration | max duration |
|---|---|---|---|---|---|---|---|---|
| REQ-012 | 14 | 0 | — | — | 0 | — | — | — |
| REQ-013 | 8 | 0 | — | — | 0 | — | — | — |
| REQ-014 | 4 | 0 | — | — | 0 | — | — | — |
| REQ-015 | 8 | 8 | 8 | 0 | 2.7770 | 0.3471 | 53.1 s | 62.8 s |
| REQ-016 | 11 | 11 | 11 | 0 | 2.5688 | 0.2335 | 27.6 s | 48.1 s |
| REQ-017 | 11 | 11 | 11 | 0 | 2.7300 | 0.2482 | 31.4 s | 69.9 s |
| REQ-018 | 7 | 7 | 7 | 0 | 1.9785 | 0.2826 | 39.7 s | 152.8 s |
| REQ-019 | 10 | 10 | 6 | 4 | 2.1725 | 0.2173 | 34.6 s | 78.1 s |
| REQ-020 | 8 | 8 | 8 | 0 | 2.0784 | 0.2598 | 37.9 s | 45.9 s |
| REQ-021 | 4 | 4 | 3 | 1 | 0.7633 | 0.1908 | 34.2 s | 41.8 s |
| REQ-022 | 8 | 8 | 4 | 4 | 0.8587 | 0.1073 | 13.6 s | 38.2 s |
| **Total (REQ-012+)** | **93** | **67** | **58** | **9** | **15.9273** | **0.2377** | — | — |

Notes on the table:

- **REQ-012 to REQ-014 have specs gate records but no verifier run.** Gate layer 3 landed on `main` with `REQ-012/S-5` (commit `66dc62e` `land(REQ-012/S-5)`, 2026-12-08T19:52:57Z; the `verify` code first appears in `0fce729` `feat(REQ-012/S-5): green`, 2026-12-08T19:45:54Z — appendix). The last specs record of REQ-012 is 2026-12-08T15:56:56Z, and REQ-013/REQ-014's are 2026-12-07: all their gates ran before the layer-3 code existed, so no verifier could run for them. The same holds for REQ-006 to REQ-011 (40 further specs records, all before the code landed; 0 verify runs — appendix).
- **The 9 error runs**: `REQ-019/S-3..S-6` at 2026-12-12T09:57Z (the first lasted 20.4 s and cost 0.1890 USD; the other three ended in under 0.6 s at 0 cost) and `REQ-021/S-3`, `REQ-022/S-1..S-4` at 2026-12-12T14:08Z (all under 0.6 s, 0 cost). Each produced a failing gate record with `VERDICT_INVALID` — "the verifier wrote no verdict" ([gate.ts:133](../../packages/kernel/src/cli/commands/gate.ts)) — and each target was re-run successfully later the same day (the final specs record of every one of the 92 gated targets is `pass` — appendix). The cause of the errors is not readable from the committed records: their raw outputs are git-ignored (section 7.5).
- **Final state**: every one of the 92 story targets that has a specs record ends on a passing latest record (appendix). Of the 133 specs records, 116 passed and 17 failed; the 17 failures are the 3 `AC_STRUCTURE` records of REQ-012/S-4..S-6 (cleared by re-runs the same minute), 5 `VERIFIER_REFUSED` records and 9 `VERDICT_INVALID` records (appendix).
- **Cross-check**: the W2 plan's "a specs gate about 0.28 USD" ([03-waves.md:89](../bootstrap/03-waves.md)) matches REQ-018's measured 0.2826 USD/run; the overall mean is 0.2377 USD/run over 67 runs and 42 distinct story targets (appendix).

## 9. Lot 2.7's four items, where they stand today

Facts only, from the sections above:

1. **Spec writer agent**: the playbook exists — [spec-writer.md](../../packages/kernel/playbooks/spec-writer.md), `agent: spec-writer`, `stage: specs`, `effort: medium` ([spec-writer.md:1-11](../../packages/kernel/playbooks/spec-writer.md)); its steps tell the writer to run `fx check impacted` ([check.ts:30-51](../../packages/kernel/src/cli/commands/check.ts)), `fx spec check` and `fx gate specs` ([spec-writer.md:32-35](../../packages/kernel/playbooks/spec-writer.md)) and to write `checklists/specs-S-<n>.yaml` ([spec-writer.md:34](../../packages/kernel/playbooks/spec-writer.md)). [project.yaml:26](../../.factory/project.yaml) configures `agents.spec-writer` (`claude-sonnet-5-5`, effort medium). But **no file under `packages/kernel/src/` references the spec-writer agent** (appendix): no code loads its playbook or spawns it. The playbook is checked by `checkPlaybook` like every playbook ([playbook.ts:53-75](../../packages/kernel/src/spec/playbook.ts)), and four test files reference the name: [config-read.test.ts:94-102](../../packages/kernel/test/unit/story/config-read.test.ts) (the agent setting is read and validated), [spec-writer-playbook.test.ts](../../packages/kernel/test/integration/spec/spec-writer-playbook.test.ts), [spec-writer-impacted.test.ts](../../packages/kernel/test/integration/spec/spec-writer-impacted.test.ts) and [fail-before-code-playbooks.test.ts:13-14](../../packages/kernel/test/integration/spec/fail-before-code-playbooks.test.ts).
2. **Request-level specs gate**: gates run on story targets only — the `TARGET` regex ([checklist.ts:6](../../packages/kernel/src/gate/checklist.ts)), the per-story checklist path ([run.ts:84-85](../../packages/kernel/src/gate/run.ts)), the CLI usage lines ([gate.ts:21-26](../../packages/kernel/src/cli/commands/gate.ts), [spec-check.ts:9](../../packages/kernel/src/cli/commands/spec-check.ts)); request-level checklists are documented as "from W2" ([02-spec-format.md:19](../bootstrap/02-spec-format.md)) and none exists (0 files, appendix). Lot 2.6 (request gates, [03-waves.md:82](../bootstrap/03-waves.md)) precedes 2.7 and owns that target form; the story-target assumptions are mapped in [request-target-map.md](request-target-map.md).
3. **Specs gates going stale when `request.md` changes**: already implemented through the gate fingerprints — `request.md` is in every specs record's upstream set ([fingerprint.ts:30](../../packages/kernel/src/gate/fingerprint.ts)) and a change is seen on every read as `UPSTREAM_CHANGED` (section 7.2), blocking `fx story start` and the build gate. What does not exist: any record written at the moment `request.md` changes, and any command that reports staleness across targets beyond `fx gate status` for one target ([gate.ts:43-57](../../packages/kernel/src/cli/commands/gate.ts)).
4. **Amending a landed story's Notes**: `fx spec amend` exists (section 3) and amends whatever changed under the request folder — it is not Notes-specific: `amendedFiles` takes every changed file under the folder except `build` checklists ([amend.ts:34-37](../../packages/kernel/src/story/amend.ts)). It re-gates the target and its transitive dependents at stage `specs` ([amend.ts:83-89](../../packages/kernel/src/loop/amend.ts)) and commits on the integration branch ([amend.ts:46-70](../../packages/kernel/src/loop/amend.ts)). One amendment today was made after the story had landed (REQ-017/S-4, section 7.4). The lot 2.0 plan names the same mechanism for adding `kind: tests` to stories before they run ([03-waves.md:71](../bootstrap/03-waves.md), [CHANGELOG.md:20](../../CHANGELOG.md)).

## Questions

1. **The playbook front matter's `stage` field has no runtime meaning in the code.** It is validated against `PLAYBOOK_STAGES` ([playbook.ts:14](../../packages/kernel/src/spec/playbook.ts), [playbook.ts:65](../../packages/kernel/src/spec/playbook.ts)) but nothing reads it: the only header value the runtime reads is `effort` ([config.ts:195](../../packages/kernel/src/story/config.ts)). The verifier playbook declares `stage: build` ([verifier.md:4](../../packages/kernel/playbooks/verifier.md)) yet judges the `specs` gate ([gate.ts:111-139](../../packages/kernel/src/cli/commands/gate.ts)), and the spec-writer playbook declares `stage: specs` ([spec-writer.md:4](../../packages/kernel/playbooks/spec-writer.md)). Is the field pure metadata, or does a stage carry a meaning the code does not yet use?
2. **The cause of the 9 error `verify` runs is not recoverable from the committed records.** Eight of them ended in under 0.6 s with 0 tokens and 0 cost, one (`REQ-019/S-3`) ran 20.4 s and cost 0.1890 USD; `runs.jsonl` carries only `status: "error"` ([record.ts:49](../../packages/kernel/src/measure/record.ts)) and the raw outputs are git-ignored ([.gitignore:5](../../.gitignore)). Is there another source for the error reason? (Lot 2.5 plans "the error reason of a failed run in `runs.jsonl`", [03-waves.md:81](../bootstrap/03-waves.md), which confirms the gap.)
3. **`fx spec amend` and what follows the amendment.** `commitAmendment` parents on the existing `fx/<request>/integration` ref when it exists, else on the main branch ([amend.ts:47-49](../../packages/kernel/src/loop/amend.ts)), and it leaves the main checkout's working tree untouched: the amended files stay uncommitted there, because the commit happens through a temporary index ([amend.ts:52-66](../../packages/kernel/src/loop/amend.ts)). Nothing in the code or the records says what happens to those working-tree changes afterwards, or how the integration-branch commit reaches `main` (a PR? `fx state sync`?). All 5 amendments today are on `REQ-017`, whose integration branch still exists (`git branch -a`, appendix), so the records do not show the flow for a story whose lot is long merged.

## Appendix — commands

Run in the worktree at `origin/main` `68be718` (node 26.14.0 via nvm for the CLI calls; the JSON figures were computed with small node scripts kept in `/tmp`, never committed).

```bash
# the data's commit
git rev-parse --short origin/main                     # 68be718
git log --oneline -1 origin/main                       # Merge pull request #46 ...
git show -s --format='%h %ad %s' --date=iso 66dc62e 0fce729 50bef34   # land(REQ-012/S-5) 2026-12-08 20:52:57 +0100 (= 19:52:57Z); green 20:45:54 +0100 (= 19:45:54Z); review fix 20:52:48 +0100
git log --oneline -S "readGateVerify" -- packages/kernel/src          # 0fce729 feat(REQ-012/S-5): green
git log --oneline -S "verdictPrompt" -- packages/kernel/src           # 0fce729 feat(REQ-012/S-5): green

# the usage lines (allowed: --help only)
node packages/kernel/src/cli/main.ts spec --help      # exit 2, the usage of section 2
node packages/kernel/src/cli/main.ts gate --help       # exit 2, the usage of section 4

# no spec-writer agent in the kernel source; tests do reference it
grep -rn "spec-writer\|specWriter\|spec_writer" packages/kernel/src             # no match
grep -rln "spec-writer" packages/kernel/test                                    # config-read, spec-writer-playbook, spec-writer-impacted, fail-before-code-playbooks

# checklist counts
ls .factory/requests/*/checklists/specs-*.yaml | wc -l          # 92
ls .factory/requests/*/checklists/specs-*.yaml | cut -d/ -f3 | sort | uniq -c  # per request (section 6)
ls .factory/requests/*/checklists/*.yaml | grep -v -- "-S-" | wc -l            # 0 request-level checklists
node -e '... reads all 92 specs checklists, extracts the "- id:" lines ...'    # all 92: behaviour-described, ac-verifiable, rules-listed, files-predicted

# state record counts
wc -l .factory/state/*.jsonl                                   # amendments 5, gates 228, overrides 16, runs 342, steps 405
node -e '... gates.jsonl ...'                                  # 133 specs records: 116 pass, 17 fail; 58 with a verifier field; problem codes AC_STRUCTURE 6, VERIFIER_REFUSED 5, VERDICT_INVALID 9; all 133 fingerprint request.md; every one of the 92 targets ends on a passing latest record
node -e '... overrides.jsonl ...'                              # 16 records, all stage build, no cause field
node -e '... amendments.jsonl + steps.jsonl landed records ...' # 5 amendments (all REQ-017); REQ-017 landing times vs amendment times (section 7.4)
node -e '... steps.jsonl ...'                                  # step names: started 83, red 83, green 62, landed 79, defect 13, review 24, discard 8, review_red 21, review_fixed 21, dispute 3, ruling 3, red_refused 4, paused 1 — no specs step

# costs of specs gate runs (the /tmp script /tmp/t14-specs-costs.mjs, kept out of the repo; its core):
node -e '
const fs = require("fs");
const runs = fs.readFileSync(".factory/state/runs.jsonl","utf8").split("\n").filter(Boolean).map(JSON.parse);
const v = runs.filter(r => r.step === "verify");               // 67 runs, all agent "verifier"
const byReq = new Map();
for (const r of v) { const q = r.target.split("/")[0]; if (!byReq.has(q)) byReq.set(q, []); byReq.get(q).push(r); }
for (const [q, rs] of [...byReq.entries()].sort()) {
  const cost = rs.reduce((s, r) => s + (r.cost_computed ?? 0), 0);
  console.log(q, rs.length, cost.toFixed(4), (cost / rs.length).toFixed(4));
}
// totals: 67 runs, 15.9273 USD, mean 0.2377; 42 distinct targets; 58 success, 9 error (0.189037 USD of it);
// per-request medians/max durations as in section 8 (same script).
'
node -e '
const fs = require("fs");
const runs = fs.readFileSync(".factory/state/runs.jsonl","utf8").split("\n").filter(Boolean).map(JSON.parse);
const v = runs.filter(r => r.step === "verify");
let max = 0, mismatch = 0;
for (const r of v) {
  max = Math.max(max, Math.abs((r.cost_reported ?? 0) - (r.cost_computed ?? 0)));
  if (Number((r.cost_reported ?? 0).toFixed(6)) !== (r.cost_computed ?? null)) mismatch++;
}
console.log(max, mismatch);                                    // 4e-7 USD max difference; 0 runs where cost_computed differs from cost_reported rounded to 6 decimals
'
node -e '
const fs = require("fs");
const runs = fs.readFileSync(".factory/state/runs.jsonl","utf8").split("\n").filter(Boolean).map(JSON.parse);
for (const r of runs.filter(r => r.step === "verify" && r.status === "error"))
  console.log(r.target, r.duration_ms, r.cost_computed, JSON.stringify(r.tokens), r.turns);
// 8 runs with every token count 0, turns 1, cost 0, under 0.6 s; REQ-019/S-3: 20395 ms, 0.189037 USD, real tokens, 5 turns
'

# question 3: the REQ-017 integration branch still exists, locally and on the remote
git branch -a | grep REQ-017                                   # fx/REQ-017/S-1..S-4 and fx/REQ-017/integration (local, checked out elsewhere)
git ls-remote --heads origin "fx/REQ-017*"                     # refs/heads/fx/REQ-017/integration on the remote
```
