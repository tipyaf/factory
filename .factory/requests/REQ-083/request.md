---
format: 1
id: REQ-083
type: improvement
title: "Two requests side by side give a right result"
wave: W3
components: [kernel]
rules: [CODE-002, CODE-004, TST-001, TST-004, TST-005]
---
## Need
A factory exists to save a lot of time and to do things in parallel (user, 2026-12-30; UN-44). Today the scheduler runs one stage command at a time: `scheduler.max_parallel` is 1, and 5 of the 7 stages run alone even above 1. It was never raised because two commands in one checkout can take the same id or the same file, erase what the other wrote, stop on each other, or call a request `merged` when its code is not on `main`. This request corrects these. REQ-086, of the same lot, then lets the machine say how many run.

## Scope
- Two commands at once in one checkout never take the same id or the same file
- A command never erases what another command wrote, and does not stop on it
- Stages of different requests run side by side
- A request is `merged` only when its code is on the main branch

## Out of scope
- How many commands the machine can carry, and the turn of the heavy checks: REQ-086.
- One state folder per request (P-46, lot 3.8). Two open pull requests still conflict on the state files, as they do today, and `fx request sync` still repairs it.
- The order of two open pull requests, and `main` that moves only when nothing runs: the merge queue (lot 3.10).
- New starts while local `main` is behind `origin`: after each merge on GitHub the scheduler starts nothing until the running commands end (`keepMain`, `loop/schedule-run.ts`). The merge queue (lot 3.10) takes it; H-1 of REQ-086 counts the time lost.
- A command that a person starts: it still holds every start of the scheduler.
- Two clones of one repository (row A2-K-11 of the W2 debt): the rule of one service checkout stays.
- Stories of one request in parallel (ADR-0024): proposed as lot 3.23.
- A change of a review rule or of the merge rule.

## Stories
- S-1 — Two commands at once never take the same id or file
- S-2 — A command does not erase what another wrote, nor stop on it
- S-3 — Stages of different requests run side by side
- S-4 — A request is merged only when its code is on main

## Notes
**Items this request cites**: SEC-023, SEC-089, SEC-011, SEC-135.

- SEC-023 (review item, and an exception): the lock of S-1 is the first SQL of the kernel. Its one module, `state/held-lock.ts`, opens a `node:sqlite` file that holds no data, runs fixed statements only (`BEGIN EXCLUSIVE` and the end of the transaction) and builds none from a value or an identifier. Today the lint refuses `node:sqlite` everywhere but `core/src/db/database.ts` (`packages/core/lint.config.js`): S-1 allows that one file more and keeps the refusal of a built query in it (S-1, AC-7).
- SEC-089: a verifier run still has exactly one writable path, its own verdict file (S-1, AC-5). No other sandbox change.
- SEC-011: the secret scan of an amendment still runs before the commit, on the same content (S-2).
- SEC-135: the raw output stays in the same `0700` folder; its file is now created only if absent (S-1).

**Probe**: probe.md

**Threat model.** The faults corrected here are accidents between two processes of one person's kernel in one checkout. They are not a defence against an agent: the engine sandbox of SEC-089 is, and it does not change. Not covered: two clones, a second computer, and a shared network folder, where a file lock is not reliable (HYPOTHESIS).

**What the study refutes** (probe.md holds the proofs).
- Two processes that append records at once lose and cut nothing up to 80 KB (the largest record today: 83 KB). No lock on appends is needed. Above 512 KB a line is written in parts and lines broke: S-1 appends a line in one write call.
- No worktree per stage is needed: the writer agents have their own, and the other shared places are few.
- Row A2-K-11 is about two clones. It is not a condition of `max_parallel` in one checkout.
- Lot 3.8 is not a condition of a right result: the wrong `merged` is corrected on the reading side (S-4), and a second `fx request sync` duplicates no state line (tried twice, `check-records.sh --compare` passed).

**Order.** S-1 and S-2 first, in any order; S-3 after both; S-4 on its own. The request is built after REQ-078 (pull request 246) and lots 3.20 and 3.21, which change the same files (`loop/land.ts`, the story loop, `scripts/preflight.ts`), and before lot 3.19.

**Conditions of the audit of limits before `max_parallel` 2.** 1 and 2 (run id, raw file, appends): S-1; appends need no lock. 3 (lot 3.8): refuted, see above; if the measured cost of the second merge eats the gain, `max_parallel` stays 1 until lot 3.8 (REQ-086, H-2). 4 (`main` moves only when nothing runs): a loss of time, not a wrong result; lot 3.10. 5 (two children and the git locks): no error in 2 × 25 worktree cycles; S-3, AC-3 runs two at once. 6: S-3. 7: REQ-086.

**By hand in the pull request** (no story).
- **H-1, what leaves `merged`.** `fx status` is run on the checkout of this repository before and after S-4. Done when the pull request lists each request whose state changed, with the branch and the commit that is not on `main`, and none of them is a request whose code is in fact there.

- **H-2, large records.** Two processes append 20 records of 700 KB and of 3 MB each to one file, five times. Done when the pull request holds the result and every line is whole.
- **H-3, the tests of macOS.** Each new integration test that needs macOS is listed in `scripts/macos-integration-tests.txt`. Done when `pnpm test:macos` runs them.

**Forecast.** 4 stories at 6.0 USD (`03-waves.md`, measured on W3): 24 USD. Gates: about 6 USD (HYPOTHESIS, from REQ-078: 19.38 and 5.16 for 4 stories).
