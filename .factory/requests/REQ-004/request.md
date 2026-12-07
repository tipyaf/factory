---
format: 1
id: REQ-004
type: feature
title: Story loop on headless Claude Code
wave: W0
components: [kernel]
rules: [CODE-002, CODE-003, TST-001, TST-002]
---
## Need
The pre-factory must take one specified story to landed code on its own: failing tests first by a test author, code by a developer who cannot touch those tests, every step proved by a script, and a crash never losing work (ADR-0011, ADR-0005, design section 01 "Resumption").

## Scope
- A worktree and branch per story, on a per-request integration branch.
- Running an agent through headless Claude Code with path restrictions, measured.
- Red step and red gate.
- Test protection and integrity check.
- Green step with a bounded number of runs.
- Commit order check and landing.
- `fx story run`, resumable from git.
- Minimal test author and developer playbooks.

## Out of scope
- Review step, build compliance checks, independent verifier, disputes (wave 1).
- Stage chaining and parallel stories (wave 2).
- The full suite and the PR (wave 2, per request).

## Stories
- S-1 — Story worktree and branches
- S-2 — Run an agent through headless Claude Code
- S-3 — Red step and red gate
- S-4 — Test protection and integrity check
- S-5 — Green step
- S-6 — Commit order check and landing
- S-7 — fx story run, resumable

## Notes
Depends on REQ-002 (spec checks), REQ-003 (gate records, fingerprints) and REQ-005 (run records). The Claude Code version is pinned in `packages/kernel/package.json` (`fx.claudeCodeVersion`) and checked at start. State records go to `.factory/state/` of the main checkout, never of a story worktree. Step records in `steps.jsonl` are `{ at, level, target, step, ... }` with `step` one of `started`, `red` (plus `fingerprints` of the test files), `green`, `landed`, `discard` (plus the discarded `paths`) and `defect` (plus `kind` and `problems`). A defect is open until a later `build` override for the same target. Integration tests never call a model: they put a fake `claude` executable first on `PATH` that replays a scripted session (edits files, writes a captured output stream).
