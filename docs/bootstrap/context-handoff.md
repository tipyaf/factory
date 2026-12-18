# Context handoff

When a session must clear its context (ADR-0069: 55 % or more, a compact band after the 3rd compact or in handoff-only mode, or 60 % or more), it first writes a handoff file. The next session, or the same one after the clear, restarts from that file alone. Write it at a safe point: no live background task or monitor, no long command in flight (wait for it, never kill it).

The file lives outside the repository, in `factory-handoffs/<task-name>.md` next to the main checkout. It is never committed: it may name local paths and session state. It holds no secret, key, password or personal e-mail address.

## Checklist
- **Task:** the goal in one or two sentences, and who started the session (its session id when it is a child session).
- **State:** what is done, what is not; the branch, the last commit, the PR if any.
- **Uncommitted work:** each changed file and why, or "none".
- **Running:** each background command, monitor or CI run still in flight, how to check it, and what to do with its result; or "none".
- **Files:** the files that matter for the next step, with the exact lines or sections when useful.
- **Decisions:** what was decided and why, with the coordination-log lines or messages they came from.
- **Next steps:** in order, the first one doable without reading anything else.
- **Open questions:** what waits on the user or another session, and whom to ask.
- **Context counter:** the compacts used in the session before the handoff.

## Orchestrator handoff
The orchestrator's handoff also holds a **Lots in flight** table, so that no lot is lost when the orchestrator clears its context (build process rules, [README](README.md)):

| Lot | Request | Session | Expected | Done | Remaining | Last activity (UTC) |
|---|---|---|---|---|---|---|

The table is generated, never kept by hand (determinism principle, [README](README.md)): once lot 2.19 lands, `fx status` computes it, expected from the plan's stories, done from the landed records, remaining as the difference, last activity from the last record or pull request, and the handoff pastes its output with the commit it was computed at. Until then the orchestrator computes it from `.factory/state`, [03-waves.md](03-waves.md) and the coordination log, and says so. The Session column comes from the coordination log until W3 (owner sessions as records). A lot stays in the table until it has landed and its records are complete. Each session that runs a lot reports what it did, where it stands and what remains, in the coordination log, at least when it starts, at each stage end and when it stops.

## Template

```markdown
# Handoff: <task-name>

- Written: <UTC time>, at <context %>, after <n>/3 compacts
- Session: <name or id>; started by <session id or "user">
- Branch: <branch> at <commit>; PR: <link or none>

## Task
<goal>

## Done
- ...

## Not done
- ...

## Uncommitted work
- <file>: <why> (or "none")

## Running
- <command or monitor>: <how to check it>, <what to do with the result> (or "none")

## Files
- <path>: <why it matters>

## Decisions
- <decision>: <reason, source>

## Next steps
1. ...

## Open questions
- <question>: <who answers>
```
