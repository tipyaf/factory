---
format: 1
id: REQ-085
type: feature
title: "From an open pull request to main without a session, with a merge queue; automatic merge built switched off"
wave: W3
components: [kernel, core]
rules: [CODE-002, CODE-004, TST-001, TST-004, TST-005]
---
## Need
After lot 3.5 a request goes from validated design to an open pull request without a session (ruling R-A2-3). From there to `main` a session still joins `main`, waits for CI, starts the review, runs the macOS proof and merges (UN-37, P-6). Several pull requests wait at once, and each merge can put the others in conflict. The user wants them taken in one order computed from facts, the first ready first, without a conflict that costs a new development (UN-45).

## Scope
- One order of the open pull requests, computed by a script from facts, after a simulated merge; only shared source files keep two requests from being built side by side
- The combined tree of two pull requests is typechecked and tested in the box before their order is fixed
- A pull request of a request goes from open to ready without a session: join of `main`, CI, review, macOS proof; every open pull request shows whether it has its review
- A conflict in a source file is repaired by one bounded agent run, then reviewed again; a conflict in a test file waits for a person
- The merge is built and switched off: a person merges
- The core service runs the queue

## Out of scope
- Switching the automatic merge on (ADR-0016: level L4).
- Scanners of CI running from the code of `main`: a condition of any switch-on, not built here. A change of the gate waits for a person (S-5).
- Correcting the findings of a NO-GO review: the pull request is parked with them (see Notes, open point 1).
- A second machine, speculative or batched merges, GitHub's merge queue (not offered for a repository owned by a user).
- `max_parallel` and the machine turn for wide checks (REQ-086).
- Moving the checkout of the service while agents run (see Notes, open point 3).

## Stories
- S-1 — One order for the open pull requests, computed after a simulated merge
- S-2 — The combined tree of two pull requests is checked in the box before the order is fixed
- S-3 — A pull request of a request goes from open to ready without a session
- S-4 — A conflict in a source file is repaired by one bounded agent run
- S-5 — The merge is built switched off and refuses when `main` is not protected
- S-6 — The core service runs the queue

## Notes
**Items this request cites**: SEC-023, SEC-061, SEC-069, SEC-089, SEC-091, SEC-096, SEC-098, SEC-115, SEC-011, SEC-150.

- SEC-023 (every lot): no query and no change of the lint. The journal of the queue is a JSONL file; the lock of `fx merge run` is the named lock of `state/held-lock.ts` (REQ-083, in `main` since PR 258).
- SEC-061 (every lot, review item): each input added here is read through a check of its form: the answers of `gh` (S-1, S-3, S-5), the lines of the queue journal and of the review journal (S-1, S-2), the settings of the environment (S-3, S-6), the result of the commands run in the box (S-2) and of the repair run (S-4), `merge.auto`, the components of `project.yaml`, the paths and modes of a change, the stop file and the commit given to `--after` (S-5).
- SEC-069 and SEC-115 (every lot): no file upload and no change of a workflow file.
- SEC-089: the repair run is an agent run in the engine sandbox of a story, and writes only the files in conflict; the commands that judge it run in the command sandbox (S-4, AC-1 and AC-2).
- SEC-091 (review item): no new secret. What stays exposed on the Mac is said in the threat model.
- SEC-096 (review item): the queue gets no identity of its own here; a switch-on needs one (open point 4).
- SEC-098 (review item): a fork's code is never run; a pull request by hand gets a review and nothing else (S-2, AC-1; S-3, AC-1).
- SEC-011: the secret scan runs before each push of a join or of a repair (S-3, AC-5; S-4, AC-2). The journal holds no secret.
- SEC-150 (every lot): this list.

**Probe**: probe.md

**What exists before the build.** `planTick` (`story/schedule-plan.ts`) already holds back a request whose stage is `build`, `acceptance` or `pr` when its `predicted_files` (all of them) collide with those of a request in flight, or of one whose build, acceptance or pull request command is running or chosen (of two requests in flight, only the worse ranked one waits); an unknown footprint collides with everything. A request stays in flight until its integration branch is in `main`. Missing: a shared document blocks like a shared source file (S-1 changes that), and nothing measures a wrong prediction (ADR-0024; not built here).

**The order, and what was challenged in it.**
- `git merge-tree` of two heads is not the merge that happens. The queue simulates `main` + A, then + B (S-1). It takes about 0.01 s (measured on PR 245 and 246, 2026-12-30).
- A conflict, in the text or in the meaning, is the same in both orders. No order avoids it; the order only says which pull request pays. The combined check is therefore a fact for the order, never a gate. The gate stays what `scripts/merge.ts` already asks of a code change: a head that is not behind `main`, with CI and tests passed on it.
- Clean text merges do break builds (33 % of 399 in Brun et al. 2011; 2 to 15 % failed to build in Kasi and Sarma 2013; old, human-written histories).
- A conflict costs a new review: `fx review keep` drops the GO when a merge is not the automatic one.
- A shared document no longer keeps two builds apart (S-1). Its price: the second request still sees `main` moved and runs `fx request sync` before its pull request; a text conflict in a document there ends `failed` and waits for a person.
- "Cheapest to redo" is computed, never judged (S-1). Only ready pull requests compete: one that is not ready never holds a ready one, because nobody knows when it will be.

**Threat model.** Protected: `main`; the Mac, with the user's `gh` token (admin) and the review records.

| Threat | Protection (canary test) |
|---|---|
| A stranger's pull request from a fork | never reviewed, checked, joined or run (S-3 AC-1) |
| Code of a pull request run on the host before anyone read it | the macOS proof starts only after a passing review of that head; the combined check runs in the box; a repaired tree is judged in the command sandbox (S-2 AC-2, S-3 AC-3, S-4 AC-1 and AC-2) |
| Attributes or settings of git change a simulated merge | the merge runs in an empty repository with no setting and no attribute (S-1 AC-2) |
| The head or `main` moves between the check and the merge | the head is given to GitHub; the base is compared after the merge and the queue stops (S-5 AC-3) |
| A change of the kernel, of the core, of CI, of the box or of the queue merges itself | it always waits for a person (S-5 AC-2). Documents and records that steer gates do not wait: the list of S-5 is narrowed before any switch-on (open point 4) |
| A push of a join or of a repair publishes a secret | the scan of `fx request pr` before each push (S-3 AC-5, S-4 AC-2) |
| A test of the combined tree reaches the engine login of the box | it runs in the sandbox inside the box (S-2 AC-2) |
| The switch is turned on while GitHub enforces nothing | refused (S-5 AC-1) |
| Repeated paid reviews | one review run for a head, at most three rounds, no `decide` (S-3 AC-4) |
| The repair run changes more than the conflict, or weakens a test to pass | the commit is refused; a conflict in a test file gets no run (S-4 AC-2) |

Not protected: the macOS proof runs code of a reviewed pull request on the Mac, outside any sandbox, and a review by a model is not a sandbox (other layer: SEC-091, no secret of value on that Mac; the `gh` token is one, and stays exposed). A person or a session merging by hand with admin rights. A process of the same user that writes the queue's journal. The CI of a pull request runs that pull request's workflow files.

**Prior art.**
- GitHub's merge queue: organizations only (https://raw.githubusercontent.com/github/docs/main/data/reusables/gated-features/merge-queue.md).
- The merge endpoint and `--match-head-commit` compare the head, not the base (https://docs.github.com/en/rest/pulls/pulls#merge-a-pull-request).
- Uber SubmitQueue and Zuul keep the arrival order and speculate (https://blog.acolyer.org/2019/04/18/keeping-master-green-at-scale/, https://zuul-ci.org/docs/zuul/latest/gating.html); at one merge at a time neither speculation nor batches are needed.
- `git merge-tree` reads the attributes of the working tree unless told otherwise (https://git-scm.com/docs/gitattributes, https://git-scm.com/docs/git).
- Untrusted pull request code and machines that hold rights (https://securitylab.github.com/resources/github-actions-preventing-pwn-requests/, https://docs.github.com/en/actions/reference/security/secure-use).
- Brun et al. (https://people.cs.umass.edu/~brun/pubs/pubs/Brun11fse.pdf).

**Facts on GitHub (read 2026-12-30).** The ruleset of `main` restricts updates, asks a pull request and the two required checks, does not ask for an up-to-date branch, and lets the admin role bypass it always. PR 246 shows `BLOCKED` while `MERGEABLE`: HYPOTHESIS, `gh pr merge` without `--admin` is refused today. `docs/install/going-private.md` says the same: the ruleset restricts updates to the bypass. So a merge by a person needs the bypass today. S-5 never uses `--admin`.

**Open points.**
1. A NO-GO still needs a session or a person: the chain is without a session only when the review passes. Who corrects (a developer run, in a lot that is not in the plan yet) is a decision.
2. A ready pull request never waits for one that is not ready, even when the other would be cheaper to merge first.
3. Each merge moves `main`; the scheduler moves its checkout only when no agent runs (`schedule-run.ts`, `keepMain`), so with `max_parallel` above 1 a merge can hold new starts until the running ones end. REQ-083 names this lot for it. **Ruling (2026-12-31): this request does not take it.** With `max_parallel` 1, the value of `main`, a running command already holds every other start, so a merge adds no wait behind the scheduler's own commands. The checkout does not move under a running command because the move may bring new code (`schedule-run.ts`). Above 1, H-1 of REQ-086 measures the time lost, and a later request takes it if that figure asks for it.
4. The switch of S-5 can only be turned on after the rule that restricts updates of `main` is removed, and after the queue has an identity of its own without bypass (two GitHub settings that only the user changes), after the scanners of CI run from the code of `main`, after the list of condition 4 of S-5 is narrowed: the security checklist, `docs/kernel/attack-checklist.md`, `docs/decisions/`, `.factory/requests/` and `.factory/state/` come off it, and after a merge that is killed leaves a stop: today a queue or a script killed between the merge call and its end writes none, so the check of the base of that merge is lost.
5. A command of the combined check that never ends is stopped by a person (ADR-0076, S-2). **Ruling (2026-12-31): no story here shows it.** ADR-0076 gives the runs that the kernel starts its causes later. No need named a display of their running command and its age: it is added to UN-49 (`docs/bootstrap/04-user-needs.md`) with this correction. Until then a person applies the table of ADR-0076 and finds the command and its age with `ps`.

**Order.** S-1, then S-2, then S-3; S-4 and S-5 after S-3; S-6 last.

**Order among lots.** REQ-083 and REQ-086 first (lot 3.22, on which lot 3.10 depends; REQ-083 is in `main`, REQ-086 is not built yet), then REQ-084 (lot 3.8), then this request. REQ-083 changed `loop/request-pr.ts` and brought the lock module; REQ-086 changes `story/config.ts`.

**Forecast.** About 39 USD of build (estimate: 34 criteria at 0.9 to 1.3 USD, the build cost for each criterion of recent lots, so 31 to 44), against 17 + 2 first in the plan: two stories more than planned (the combined check and the repair), and the fixes of the red team and of the reviews. The specs runs of this request were recorded at 31.38 USD before this correction (62 verifier runs in `.factory/state/runs.jsonl`, 2026-12-31). The correction of this paragraph changes `request.md`, so the 7 specs gates run again (about 3.3 USD, the sum of their last runs), and the gates during the build add 0 to 11 USD as on REQ-074 to REQ-083 (HYPOTHESIS), so the request will end between about 66 and 90 USD; a further correction of the specs adds about 0.5 USD for each gate it runs again. That is over `cost_caps.request` (40 USD), which counts every run of the request: the build needs 90 USD, and the orchestrator raises that cap for this request before the build (ADR-0066).
