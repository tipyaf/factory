---
format: 1
id: REQ-084
type: improvement
title: "One state folder per request"
wave: W3
components: [kernel, core]
rules: [CODE-002, CODE-004, TST-001, TST-004, TST-005]
---
## Need
Every request appends its records to the same files of `.factory/state/`. As soon as one pull request merges, every other open pull request that carries records is in conflict with `main` (P-46, agreed by the user on 2026-12-20; improvement 6 of the W2 review). Each conflict costs a manual union, a CI round and the records check.

Two related gaps:

- No single module reads the records: about 25 places name a flat file, so a change of layout means changing each of them.
- A `landed` record names no commit, so nothing can tell that the work it speaks of is on `main`.

## Scope
- One module of the kernel reads the records, from the flat files and from one folder per request
- The database copy reads the folders
- The git steps of the kernel and the records check handle the folders as they handle the flat files
- A record is written in the folder of its request; the state commit of a request holds its records and those that name no request, and a landing adds the late records of delivered requests; a kept GO survives a record file that the main branch took; a `landed` record names the commit of its merge
- One command moves the records already written into the folders, and loses, repeats and reorders none

## Out of scope
- The database as the source of truth, and an export per request from the database (W5, ADR-0062 amendments of 2026-12-23 and 2026-12-30).
- A lock on the writers, and unique ids across processes (REQ-083).
- The status `merged` of a request (REQ-083).
- The files of `.factory/state/raw/`, and every other file under `.factory/`.

## Stories
- S-1 — One reader for the records, flat files and request folders
- S-2 — The database copy reads the request folders
- S-3 — Git steps and checks handle the request folders
- S-4 — A record is written in the folder of its request, and `landed` names its commit
- S-5 — `fx state split` moves the records already written

## Notes
**Items this request cites**: SEC-011, SEC-061.

- SEC-011: the records of the folders are scanned for secrets before a commit, as the flat files are (S-3).
- SEC-061: a folder or a file that the reader does not know, and a symbolic link, are refused, never read (S-1, S-2), and no record is written through a link (S-4). The request id that names a folder is checked against `REQ-<n>` before any path is built.

Probe: probe.md

**Order.** Expand, then move: each story leaves the repository working. S-1, then S-2 and S-3 (no dependency between them), then S-4, then S-5.

**Where the records go.** `.factory/state/<REQ-n>/<kind>.jsonl`, with the eight kinds of today (`times` came with REQ-081; the database copy learns it by a separate fix). A record whose target is `factory` or `W<n>` names no request and stays in the flat file. ADR-0074.

**Requests specified and not built.** The one that lands second keeps both changes. Shared files, from the predicted files (tests aside):

- REQ-085: `check/review-join.ts`, `loop/review-join.ts`, `loop/request-pr.ts`, `loop/request-sync.ts`, `loop/review-run.ts`, `packages/core/src/cli/service.ts`, `fx-commands.md`
- REQ-086: `loop/request-check.ts`, `loop/schedule-run.ts`, `scripts/preflight.ts`, `fx-commands.md`
- REQ-087: `cli/commands/story.ts`, `loop/land.ts`, `loop/run.ts`, `packages/core/src/import/sources.ts`
- REQ-088 and REQ-089: `packages/core/src/cli/service.ts`; `loop/request-check.ts`, `scripts/preflight.ts`, `fx-commands.md`
- REQ-091: `loop/request-check.ts`, `loop/request-pr.ts`, `story/steps.ts`
- REQ-092: `check/exit-check.ts`, `story/steps.ts`
- REQ-093 also: `cli/commands/gate.ts`, `cli/commands/story.ts`, `engine/claude-code-run.ts`; REQ-094 also: `cli/commands/inbox.ts`
- REQ-093, REQ-094, REQ-095: several files of the loop, `check/exit-check.ts`, `story/steps.ts`, `scripts/preflight.ts`, `scripts/request-reuse.ts`, `fx-commands.md`
- REQ-096: `loop/review-run.ts`, `fx-commands.md`

The only new target found in their specs is a wave (REQ-092/S-2). Built after this request, each one of them finds and reads a state file through `story/record-layout.ts` and `state/read.ts`: the queue of REQ-085/S-6 wakes on a change in a folder too.

**By hand** (no story).

- **H-0, before the pull request of this request is merged: the tracking board.** It reads the flat record files of `origin/main`; it must read the folders and the flat files. Done when it shows the same figures on a fixture split in two.
- **H-1, the move of this repository, after the merge, run by the orchestrator.** It starts when every checkout has run `fx state sync` on the merge of this request (an older kernel would write the flat files back) and no reviewed pull request waits for its merge (the move ends a kept GO of a change with lines in a flat file). In a fresh clone of `main` where no other `fx` command runs (nothing else writes, and no uncommitted record of a request goes into the move), on a branch from it, run `fx state split`, commit and open a pull request that holds only the move. Done when the records check accepts it, `fx status check` on the result of its merge gives the same problems as before, and after `fx state sync` no checkout holds a flat line of a request.

**Forecast.**

| Figure | Value | Source |
|---|---|---|
| Build of 5 stories | 38 USD | 12 for S-1 (about 40 files), 4 for S-2, 22 for S-3 to S-5. Measured on the 15 stories of REQ-077, 078, 081, 082 and 083: median 6.1, mean 6.7, largest 13.9 |
| Gates | 4 USD | HYPOTHESIS |
| Gain | the records of two requests not yet delivered no longer go to the same files | P-46 |
