---
format: 1
id: REQ-078
type: bug
title: "The story loop trusts no commit it did not check"
wave: W3
components: [kernel]
rules: [CODE-002, CODE-004, TST-001, TST-004, TST-005]
---
## Need
The story loop commits, records and lands the work of agents. It takes some commits on trust, so a story that is "done" can hold files and tests that no gate judged. The person harmed is the one who trusts a landed story. Observed on `main` `2d33e000` with stand-in agents:

- A commit that added `.github/workflows/ci.yml` on a story branch reached the integration branch with no defect and no discard: after a recorded red, after a developer run that the usage limit paused, after a resumed fix round, and from an arbitration. `loop/adopt.ts` reads paths only around a missing record, `loop/green.ts` returns for a paused run before it looks at the branch, `loop/arbitrate.ts` never looks, a resumed round (`loop/fix.ts`) closes without reading paths, and `checkCommitOrder` in `story/land.ts` judges only the test files of a commit with an ordinary subject.
- A `test(T): red` commit written by hand, with an `Fx-Record` line and tests that prove nothing, was adopted and landed. `loop/adopt.ts` records a red and a ruling with no check, and `kernelMade` in `story/adopt.ts` only asks that the line parses.
- A person's own commit under `test/` blocks a story for good: `fx story retry` brings the same defect back, and `fx story restart` is refused with `RESTART_NOTHING` (`story/restart.ts`).

The sandbox is configured to refuse a commit by an agent (`story/sandbox.ts` denies writes to the main checkout). No real agent was run to measure it. These controls are the second barrier, and today the only one against a commit made by a person or a tool.

## Scope
- A person restarts a story that a moved branch, a changed test or a refused landing blocks, no commit is lost, and the messages say how to drop or keep the work
- A story does not land, and no agent is paid, on a commit that changes a path that its author may not write, and the landing merges exactly the commit that it judged
- A commit made by a run of the test author, the developer or the reviewer in a story is undone, a branch that the run moved is reported, however the run ended, and no test author runs on test files that differ from the recorded ones
- Only a commit that the kernel recorded before it made it is adopted as the kernel's

## Out of scope
- A command that accepts named commits (`fx story retry` of the commits of a defect). It is refused: it turns a refusal into an acceptance.
- The agent runs outside the story branch: the acceptance fix, the spec writer, the architect, the planner and the designer.
- The run of the verifier that diagnoses a defect: its commit is already undone.
- A commit that a person puts on the integration branch or on `main`. The review of the pull request judges it.
- `fx story red`, `green`, `review` and `fix` run by hand: they read no path of earlier commits.
- A failed check of the gate or a secret behind a commit with a kernel subject: a person takes the commit off by hand.
- A commit inside the developer's paths made after the review: the landing runs its tests and rules, no story reviewer reads it, the pull request review does.
- A process of the same user outside the sandbox: it can write the state records and `main` itself.

## Stories
- S-1 — A person restarts a story blocked by a moved branch or a changed test
- S-2 — A story does not land on a commit that changes a path its author may not write
- S-3 — A commit made during an agent run is undone, and no test author runs on changed tests
- S-4 — Only a commit that the kernel recorded is adopted as the kernel's

## Notes
**Items this request cites**: SEC-089, SEC-096, SEC-011.

- SEC-089: the sandbox is the first barrier; no setting of it changes here. S-2 to S-4 hold when it fails.
- SEC-096: git operations of a story are the kernel's. S-2 to S-4 refuse or undo the others.
- SEC-011: the new records hold object ids, test titles and paths, no secret value, and are scanned before the landing commit like the other records.

**Probe**: probe.md

**Order.** S-1 comes first: the path check of S-2 never ships without a way out for the person whose commit it refuses. Then S-2, S-3, S-4. This request is built after REQ-076: both change `packages/kernel/src/story/steps.ts`.
