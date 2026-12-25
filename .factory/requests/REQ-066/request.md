---
format: 1
id: REQ-066
type: feature
title: A command creates a request, and a bug that changes no screen skips design
wave: W3
components: [kernel]
rules: [CODE-002, CODE-004, TST-001, TST-004, TST-005]
---
## Need
UN-33 and lot 3.6. Today a request folder is written by hand, with a number that nobody checks. Design is enforced only when the request has a `dossier/` folder, so a bug without one passes the breakdown with no design and with no reason recorded, even if it changes a screen. The user decided on 2026-12-22: a minimal command creates a request; a bug that changes no screen skips the design step automatically, with the reason recorded; if a screen changes, design stays mandatory with the user's validation; in doubt, the user is asked. The bug itself is always fixed.

The same lot carries improvement 7 of the [W2 review](../../../docs/bootstrap/reviews/W2.md#7-rulings-and-decisions): a request that touches the operating system, a terminal or an outside tool starts with a short probe that its specs cite.

### How the factory knows whether a screen changes
The kernel has no notion of a screen today, and the intake agent is W4. So the answer comes, in this order, from the request's front matter (`screens`), from the user's answer to one question, or from the project configuration (every component of the request declares `has_screens: false`). Without any of these it is a doubt, and the user is asked. The answer is recorded with its source: the request, the user's answer or the components.

One rule backs the answer: a component may name the paths of its screens (`screen_paths`, a list of globs), and a bug with no `dossier/` has no story that predicts a file under them, whatever the screen decision. The specs gate refuses such a story; nothing is skipped silently. A pure logic bug on a component with screens still skips design. The breakdown gate cannot check it: `breakdown.md` names no file.

**Known limits.** The rule reads the `predicted_files` of a story, not the files its build writes: a developer may write any file under the component's `src/` (`greenWritablePaths`, `packages/kernel/src/story/green.ts:57-61`), and the scope check compares a run with those writable paths, not with the predicted files (`outOfScope`, `packages/kernel/src/story/scope.ts:11-18`). A story that predicts no screen file and changes one, or that has no `predicted_files`, is not refused by this rule. The `component` source reads the `components` of the request, not those of its stories. A `screen_paths` that is not a list of texts is read as empty, with no message. A specs gate that passed stays valid when `screen_paths`, `has_screens` or the answer changes later.

## Scope
- S-1: `fx request new` creates a request folder that passes `fx spec check`, with a number that is unused on every branch and in the plan.
- S-2: the gates of a bug follow the screen decision, with the skip and its source recorded, and a story that predicts a screen file refused.
- S-3: a doubt leaves one question to the user, and `fx spec breakdown` and the scheduler follow the decision.
- S-4: the specs gate refuses a W3 to W6 request that names neither its probe nor the reason why it needs none.

## Out of scope
- The intake agent, classification, dialogue and triage (W4). The command takes what it is given.
- The design of a bug that needs one: `fx design` does not change.
- `fx story start`: a request written by hand, with no breakdown, is gated by its specs only, as a feature is today.
- A number reserved by two clones at the same time, and branches that were never fetched.
- A check of the files a build writes against the screen paths (see Known limits).
- Detecting by itself that a request touches the system: the request says so, and the specs verifier judges the reason.
- The content of the security line of `Notes`: the command does not write it.

## Stories
- S-1 — `fx request new` creates a request
- S-2 — The gates of a bug follow whether a screen changes
- S-3 — A doubt asks the user, and the scheduler waits for the answer
- S-4 — The specs gate asks for the probe or its reason

## Notes
**Items this request cites**: SEC-061

**Probe**: probe.md

**Build order.** S-1, S-2, then S-3; S-4 is independent. Lot 3.15 works in `packages/kernel/src/loop` at the same time, so the stories put their new code in `src/cli`, `src/state`, `src/story` and `src/gate`. Only S-3 changes files of `src/loop`: `schedule-state.ts`, where the scheduler reads the facts of a request, and `schedule-run.ts`, its loop. Lot 3.15 predicts neither.

**By hand in the pull request** (no agent writes them): `has_screens: false` on `kernel`, `spike` and `core` in `.factory/project.yaml`; in `docs/bootstrap/02-spec-format.md`, the component keys `has_screens` and `screen_paths` and the step `design_skipped`; one amendment line in ADR-0033, whose sentence "design remains the only entry point to execution" is amended by the user's decision of 2026-12-22 (design 07 holds it already).

**Older requests.** S-4 applies when a specs gate runs. A request of W3 that is amended later adds one line.
