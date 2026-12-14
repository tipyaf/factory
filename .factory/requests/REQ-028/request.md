---
format: 1
id: REQ-028
type: feature
title: The specs stage
wave: W2
components: [kernel]
rules: [CODE-002, CODE-003, CODE-004, TST-001, TST-004, TST-005]
---
## Need
W2 runs a request from validated design to pull request with the human only at design and PR review (`docs/bootstrap/03-waves.md`, W2 exit). The specs stage is the one stage whose agent the kernel has never run: every request of W1 and W2 was written by hand or in an interactive session, then gated story by story. `docs/analyses/lot-2-7-scope.md` holds the reading of the kernel at `63a3267`; `docs/analyses/specs-stage-map.md` the map of the stage as it is; `docs/design/02-agents.md:97` and `docs/design/03-gates-questions.md` what the design fixes.

- **The spec writer has a playbook and no code.** `packages/kernel/playbooks/spec-writer.md` and `agents.spec-writer` exist; no file under `packages/kernel/src/` references the agent (`docs/analyses/lot-2-7-scope.md` row a). Its playbook tells it to run `fx gate specs`, which starts the verifier, an agent a sandboxed agent cannot start (REQ-026).
- **The specs gate takes story targets only.** Lot 2.6 (REQ-027) gives the `acceptance` stage a request target and refuses `specs` on one (`TARGET_STAGE_MISMATCH`, REQ-027/S-1): nothing judges `request.md` itself, that its Need is a need and that its stories cover its Scope.
- **A change to `request.md` stales every story gate and is repaired by hand.** Every specs record fingerprints `request.md` (`gate/fingerprint.ts:30`), so one edit leaves each story with `UPSTREAM_CHANGED`; `fx spec amend REQ-nnn/S-n` re-gates one story and its dependents (`loop/amend.ts:119-120`), the others one by one, each with a verifier run.
- **A landed story is re-gated like any story.** `amendSpec` asks the verifier about a story whose behaviour and ACs are built and tested (`loop/amend.ts:101-144`), 0.2156 USD a run on average.

## Scope
- The `specs` stage on a request target: items `need-described`, `scope-covered`, `stories-gated`, `rules-listed`, the checklist `checklists/specs.yaml`, the rule that every story has a valid passing specs gate (S-1).
- `fx gate specs REQ-nnn`, `fx gate status REQ-nnn` and `fx gate override specs REQ-nnn`: the verifier judges `need-described` and `scope-covered` on `request.md` and its stories (S-2).
- A landed story is re-gated without the verifier when nothing but its Notes changed, and the amendment record says so (S-3).
- `fx spec amend <REQ-nnn> --reason "<text>"`: every stale story gate, then the request gate, then the commit on the integration branch (S-4).
- `fx spec write <REQ-nnn>`: the spec writer runs in a worktree, its output is checked (regular files only, `request.md` changed in its `Stories` list alone) and copied to the main checkout (S-5); on a platform without `O_NOFOLLOW_ANY` it refuses before it starts the agent (S-7).
- `fx spec write` gates what it wrote, stories then request, and commits it; `--no-gate` stops before (S-6).
- The kernel reads what the spec writer left in its worktree only through a staging step: the agent's processes ended, every entry of the request folder walked with `lstat`, each accepted file read once from a descriptor opened with `O_NOFOLLOW_ANY` (macOS 11 and later) that is the file the walk saw, and kept in memory (S-7).

## Out of scope
- A retry of the spec writer with the problems of its output (ADR-0064): the first version stops on the first invalid output; revisit with the first measured runs.
- Spec promotion into `.factory/specs/` after delivery (the acceptance stage's item, left out of lot 2.6), mockup-state ACs and the test plan as items (W4).
- The request-level specs gate as a precondition of `fx request run`, `fx story start` or `fx request pr`: lot 2.11's scheduler decides how the stages chain (`docs/analyses/lot-2-7-scope.md`).
- The architect, planner and designer agents (lots 2.8 to 2.10): the spec writer reads `request.md` as it is, written by hand until they exist.
- The spec writer on a platform without `O_NOFOLLOW_ANY` (every platform but macOS 11 and later): `fx spec write` refuses there (S-7 Limits); an equivalent (`openat2` with `RESOLVE_NO_SYMLINKS` or a directory-descriptor walk) is a W5 item with the container.
- The sandbox of the agent run: REQ-026 (SEC-089, a dependency of this lot, not re-specified here). The container, SEC-090, is W3's.
- Revising the stories of a request that already has some: `fx spec write` refuses (`SPEC_WRITE_EXISTS`); changes go through `fx spec amend`.

## Stories
- S-1 — The specs stage on a request target
- S-2 — fx gate specs takes a request target
- S-3 — A landed story is re-gated without the verifier when only its Notes changed
- S-4 — fx spec amend takes a request
- S-5 — fx spec write runs the spec writer
- S-6 — fx spec write gates what it wrote
- S-7 — The spec writer's files are staged by the kernel before it reads one

## Notes
Lot 2.7 builds after lot 2.6 (REQ-027, specified, not built when these specs were written) and after the sandbox hotfix REQ-026: its row in `docs/bootstrap/03-waves.md` says `2.6`. The stories are written against the names REQ-027/S-1 fixes (`STORY_TARGET`, `REQUEST_TARGET`, `targetKind`, `stagesOf`, `TARGET_STAGE_MISMATCH`, `upstreamSet` with a `stories` list) and against `main` at `63a3267` for everything else. The stories are re-read against the built code of lots 2.5 and 2.6 before the lot runs; a name that moved is amended with `fx spec amend`. REQ-028's own stories have no request gate (the code that writes it does not exist): they are gated story by story, as lots 2.5 and 2.6 were. Files shared with other requests: `cli/commands/gate.ts` (REQ-027/S-2 against S-2 and S-3 here), `gate/run.ts`, `gate/checklist.ts` and `gate/required-items.ts` (REQ-027/S-1 against S-1 here), `story/steps.ts` (REQ-025 and REQ-027/S-5 against S-5 here), `engine/engine.ts` and `engine/claude-code.ts` (REQ-026 against S-7 here), and the test support `fake-claude.ts` (S-7 adds scenario keys). Building after lots 2.5 and 2.6 have landed avoids the conflicts.

Order. S-1 first; S-2 needs S-1; S-3 needs S-2 (both change `recordGate` in `cli/commands/gate.ts`); S-4 needs S-1 and S-3 (the request gate and the landed-story rule); S-5 needs S-1 (the request checklist `specs.yaml` it checks is S-1's) and S-7 (what it reads is S-7's staging); S-7 needs nothing; S-6 needs S-4 and S-5. S-4, S-5 and S-6 all change `cli/commands/spec-check.ts`, S-5 and S-6 `loop/spec-write.ts`, and S-5 alone `story/steps.ts`: they land in that order (S-4, S-5, S-6), S-7 before S-5. The specs gates run dependents last: S-1, S-2, S-3, S-7, S-5, S-4, S-6; a change to a story re-gates the stories that depend on it.

Size. Seven code stories, within ADR-0056's three to eight (the row says about 5). Estimate: 16.8 USD of builds (7 × 2.40) and 2.5 USD of gates (7 × 0.28 for the stories, 0.5 for a request gate), under the 40 USD cap; each story under 5 USD. S-5 is the uncertain one: a new agent loop with a worktree and no real run to calibrate on; its copy hardening was split out as S-7 (FIX-54) for that reason. If either build runs past 5 USD the story is split, not capped higher.

Shared decisions.
- The request checklist is `.factory/requests/<REQ-nnn>/checklists/specs.yaml`, its `target` is `REQ-nnn`, its items are `need-described` and `scope-covered` (semantic: the verifier judges them) and `stories-gated` and `rules-listed` (S-1). The script, not the checklist, decides `stories-gated`: a story without a valid passing specs gate is `STORY_NOT_GATED` or `UPSTREAM_CHANGED` whatever the item says. `rules-listed` is the request's `rules` list, checked against `.factory/rules/` by layer 1 as today.
- The request gate fingerprints `request.md`, every story file, every rule the request cites and the checklist's anchors. It runs after the story gates; no story gate depends on it. The request gate does not require the `acceptance` or `build` stage and no stage requires it.
- `REQUIRED_ITEMS.specs` and `SEMANTIC_ITEMS.specs` stay the story's lists (their tests pin them); the request's lists are new exports of `src/gate/required-items.ts` (S-1).
- New problem codes: `STORY_NOT_GATED`, `REQUEST_NO_STORIES` (S-1), `SPEC_WRITE_REQUEST_MISSING`, `SPEC_WRITE_REQUEST_INVALID`, `SPEC_WRITE_EXISTS`, `SPEC_WRITE_FAILED`, `SPEC_WRITE_SCOPE`, `SPEC_WRITE_COPY_UNSAFE`, `SPEC_WRITE_PROTECTED`, `SPEC_WRITE_INVALID`, `SPEC_WRITE_REQUEST_CHANGED` (S-5), the line codes `CHECKLIST_STAGE` and `CHECKLIST_TARGET` (S-5, a checklist whose `stage` is not `specs` or whose `target` is not the one its file name gives, reported under `SPEC_WRITE_INVALID`), `AGENT_PROCESS_LEFT` (S-7, a problem of the run). New steps `spec_written` (S-5) and `spec_gated` (S-6), both on the target `REQ-nnn`, and the optional field `files` of `StepRecord` (S-5, `story/steps.ts`).
- **Security** (ADR-0068, `docs/analyses/lot-2-7-scope.md`): SEC-089 (REQ-026) is a dependency: the first real run of `fx spec write` needs it merged; the stories' tests use the fake `claude`. SEC-061: the worktree of the spec writer is untrusted input to the unsandboxed kernel: S-7 stages what the kernel reads: the agent's processes are ended, the request folder is walked with `lstat` (hidden and ignored files included), a path is accepted only as a regular file with one link, and each accepted file is read once from a descriptor opened with `O_NOFOLLOW_ANY` that matches the walk, and kept in memory; on a platform without the flag (every one but macOS 11 and later) S-7 and S-5 refuse before the agent runs, there is no weaker fallback; S-5 validates and copies the staged bytes only, never reopening a worktree path, copies the writable paths only, never overwrites a human's edit of `request.md` or an existing checklist, and lets the agent change the `## Stories` section of `request.md` alone. SEC-012 and SEC-011 are lot 3.0's; S-5's `spec_written` record holds the copied paths and the problems as `{ path, line, code, message }` like every record (a link's target is in none: a link is refused before anything is read; a checker's message may quote a value of a staged file, as the output does).

Integration tests build their repositories with `withStoryRepo`, `fakeClaude`, `fx`, `jsonLines`, `appendLine` of `packages/kernel/test/support/story-repo.ts`; unit tests of the gate use `memoryFs` (`test/support/memory-fs.ts`); fixture requests use `REQ-010`, which is reserved. A fake verifier writes `.fx/verdict.yaml`, a fake spec writer the spec files, through `fakeClaude` (`test/integration/story/amend.test.ts` and `test/integration/spec/spec-writer-impacted.test.ts` show both patterns).

The loop runs the main checkout's kernel, so none of these stories applies to this request's own build; lot 2.7 is run by lot 2.4's tools (`fx request run`, `fx request check`, `fx request pr`), with lot 2.6's acceptance stage. Fail-before-code: each story's `Notes` say how each AC fails on `main` at `63a3267`, and after lot 2.6. The red gate demands that every test naming an AC of a code story fails before its code (`RED_NOT_FAILING`): a rejection case that already holds today shares its test with an assertion that does not.
