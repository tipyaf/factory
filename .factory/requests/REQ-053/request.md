---
format: 1
id: REQ-053
type: bug
title: Kernel hotfix - a project.yaml that does not parse stops the agents and keeps their settings
wave: W2
components: [kernel]
rules: [CODE-002, CODE-004, TST-004, TST-005]
---
## Need
Hotfix request of the ADR-0067 lane (one story), chosen by the orchestrator on 2026-12-22 for the defect found by the verification of PR #184 (finding 1, MAJOR, confirmed on `main`; `factory-handoffs/verify-pr-184.md`). `readAgentSettings` (`packages/kernel/src/story/config.ts`) catches the error of a `project.yaml` that does not parse and reads it as empty: no setting and no problem. With `model: @latest` without quotes (YAML reserves a leading `@`), `loadAgentSettings` returns `{ ok: true, settings: {} }`, and `fx spec architect`, `fx spec breakdown`, `fx spec write` and the designer start an agent with no `--model` (the CLI default).

The same text is read by `readCostCaps` and `readSchedulerConfig`, which have a `problems` list and leave it empty: a story in flight runs uncapped once a person breaks the file, and the scheduler reads `max_parallel: 1`.

## Scope
- S-1: a `project.yaml` that does not parse gives the problem `PROJECT_INVALID` with the parser's line from the agent settings, cost caps and scheduler readers, and no agent starts.

## Out of scope
- A file that parses but holds a wrong shape (`agents: 3`, a list at the top): unchanged.
- An absent file, an empty file and an absent `agents:`, `cost_caps:` or `scheduler:` section: unchanged.
- The three other catches of `config.ts` (see Notes): W3.
- A `project.yaml` that exists but cannot be read (no permission, a folder in its place) is read as absent (`cli/node-fs.ts`, `engine/claude-code-run.ts`): W3.

## Stories
- S-1 — A project.yaml that does not parse stops the agents

## Notes
**The catches of `config.ts`** (lines of `main` `58ba917b`; each read on 2026-12-22):
- line 41, `readGateVerify`: hides the error and gives no stage, so the verifier of a passing gate is skipped. No problem channel. W3. Checked by the red team with `gates.verify` listing the stage: a syntax error still fails the specs, architecture, breakdown and design gates (spec check), but an unresolved alias (`x: *nope`) passes all four without their verifier, because `spec/project.ts` uses `parseDocument`, which does not report it.
- line 53, `readLoopConfig`: hides the error and returns defaults (branch `main`, level `unknown`, no component). Callers: `amend`, `state-commit`, `schedule-state`, `request-pr`, `status-facts`, the `state` and `check` commands, the stage records, the predicted-file checks of `gate/run.ts`, the runner check of `request-check.ts`, and the host folders that `loop/sandboxed.ts` protects from kernel-run commands. No problem channel. W3. Its use for agent runs is covered by S-1's refusal in the engine.
- line 100, `readProjectBudget`: hides the error and gives the default budget of 3 tests per AC. No problem channel. W3.
- line 144, `readCostCaps`: hides it, with a problem list. Fixed by S-1.
- line 172, `readSchedulerConfig`: hides it, with a problem list. Fixed by S-1.
- line 193, `readAgentSettings`: the defect of this request. Fixed by S-1.
- Same shape outside `config.ts`: `readContextConfig` (`story/context-config.ts`). The engine refusal covers its use for agent runs. W3.

**Threat note.** S-1 only adds refusals. It guards against a setting silently dropped by a typing error in the file: the model, effort and cache of each agent, the USD caps, and the host folders an agent run protects. It does not cover a file that parses with a wrong shape, the three readers listed for W3, or an edit of the file between the engine's read and the agent's start. On a broken file `fx story status`, `retry`, `restart`, `fx request run` and `fx schedule plan` and `run` now refuse; the repair is an edit of the file, at the line the message gives.

**Overlap** (ADR-0067 rule 7): the live build of REQ-051 changes `cli/main.ts`, `cli/commands/box.ts`, `loop/request-check.ts`, `loop/box-*.ts`, `check/box-*.ts`, `story/sandbox.ts` and `story/schedule-guard.ts`; S-1 changes none of them. Both extend `scripts/macos-integration-tests.txt`; a merge keeps both sides' lines. REQ-051 merges first.
