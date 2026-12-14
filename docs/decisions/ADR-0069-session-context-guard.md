# ADR-0069 — Session context guard: compact, hand off, clear

- Status: Accepted
- Date: 2026-12-14
- Builds on: ADR-0005, ADR-0065

## Context
The factory is built by interactive Claude Code sessions: a super-orchestrator starts child sessions for specs, builds and verifications. Every turn re-reads the whole context, so a full context costs tokens on every turn, and a long one loses track of the task. Sessions kept running until the window overflowed, and the orchestrator or the user had to remind each one.

Measured on 2026-12-14 (Opus 5.5 in the desktop app): the window is 400 000 tokens and about 20 % of it is a fixed base (system prompt, tools, MCP tools, skills) that no compact frees. A compact below about 35 % therefore frees little.

What Claude Code offers to automate this (hooks and status line docs, checked 2026-12-14):
- Hooks receive `session_id`, `transcript_path` and `cwd`; `SessionStart` also receives `source` (`startup`, `resume`, `clear`, `compact`, `fork`). No hook receives the context window size.
- The transcript records the usage of each request; input + cache creation + cache read tokens of the latest main-chain assistant turn is the context size, as the status line counts it.
- `UserPromptSubmit`, `PostToolUse` and `SessionStart` hooks can add text to the model's context (`hookSpecificOutput.additionalContext`); empty output adds nothing.
- A hook cannot run `/compact` or `/clear`, and a session cannot run them on itself. Only the user types `/compact` (or auto-compact fires, at about 92 % for Opus 5.5); an orchestrator can clear a child session it started.

## Decision
**The rule.** Every Claude session working on the factory applies it, whatever its role:
- **Compact band, 35 to 45 %:** at the next safe point, compact. At most 3 compacts per session, as long as the measure shows a compact saves more than it costs (otherwise mode `handoff-only`). From 45 % the compact is overdue: ask for it before any new step.
- **Handoff, 55 % or more, or a compact band reached after the 3rd compact:** at the next safe point, write a handoff file (checklist: [`docs/bootstrap/context-handoff.md`](../bootstrap/context-handoff.md)), then clear the session and restart it from the handoff. Start no new large step.
- **Stop, 60 % or more (hard limit, never raised):** start no new work. Right after the current tool call, write the handoff and ask for the clear.
- **Safe point:** no live background task or monitor, nothing uncommitted that is not written in the handoff, no long command in flight (`fx run`, a gate, CI). Wait for a running command to end; never kill it.
- Handoff files live outside the repository, in `factory-handoffs/` next to the main checkout, one file per task (`<task-name>.md`). They may name local paths and session state, so they are not committed.

**The guard.** A hook applies the rule without anyone reminding the session:
- `scripts/context-guard.mjs`, plain JavaScript with no dependency (the hook shell may find an older `node` than the repository's), registered in the project's `.claude/settings.json` on `SessionStart`, `UserPromptSubmit` and `PostToolUse`. Every session and worktree on the repository gets it; nobody's user settings change.
- On each prompt and tool call it reads the last 512 KiB of the transcript, measures the context and compares it with the window: `FACTORY_CONTEXT_WINDOW` (tokens) when set, 400 000 otherwise; a measurement above the window means a larger one, and 1 000 000 is assumed.
- The thresholds, the window and the mode come from `.claude/context-guard.json` (defaults and bounds, changed only by a reviewed commit), then from a machine-local tuning file outside the repository (`factory-context/context-guard.json` next to the main checkout, or `FACTORY_CONTEXT_GUARD_CONFIG`). Every value is forced inside the bounds: compact between 30 and 50 %, handoff between 50 and 55 %, stop at 60 % at most, 0 to 3 compacts. Mode `handoff-only` turns every compact band into a handoff.
- It injects one short instruction when the session enters a higher band, and nothing otherwise. In the stop band it repeats every 5 points. A drop in context (after a compact or a clear) re-arms the lower bands. It costs about 100 tokens per band crossed, a few hundred per session.
- `SessionStart` with `compact` counts a compact for the session and says how many are left; `clear` and `startup` start from zero (a clear also gives a new session id). After the 3rd compact, the compact band asks for a handoff instead.
- Its state is a small JSON file per session in the system temp folder (`FACTORY_CONTEXT_GUARD_DIR` to move it), never in the repository or in `.factory/state`. Files older than 7 days are removed at session start.
- It never blocks: it exits 0 on any error, missing input or unknown shape, and the hook command ends in `|| true`. It skips subagents, whose context is their own.

## Consequences
- What is automated: the measure, the reminder at each threshold, the compact count, the escalation to a handoff. What still needs a person: `/compact` (the user types it; a child session says it is due and the orchestrator relays) and the clear (the orchestrator clears a child it started; the user clears the orchestrator).
- The window size is an assumption: a model with another window (a Sonnet or Haiku session) needs `FACTORY_CONTEXT_WINDOW` set in the environment, or the percentages are off. A session can check its real numbers with the app's `get_usage` tool.
- The measure lags one request: it is the context of the latest answered request, not counting the tool result being added.
- The guard only applies on branches that contain it: worktrees cut before its merge do not have it until they merge `main`.
