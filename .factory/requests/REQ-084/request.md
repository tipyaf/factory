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
- A record is written in the folder of its request, the state commit of a request holds only the records of that request, and a `landed` record names the commit of its merge
- One command moves the records already written into the folders, and loses, repeats and reorders none

## Out of scope
- The database as the source of truth, and an export per request from the database (W4, ADR-0062 amendment of 2026-12-23).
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
- SEC-061: a folder or a file that the reader does not know is refused, never read (S-1, S-2). The request id that names a folder is checked against `REQ-<n>` before any path is built.

**Order.** Expand, then move: each story leaves the repository working. S-1, then S-2 and S-3 (no dependency between them), then S-4, then S-5.

**Where the records go.** `.factory/state/<REQ-n>/<kind>.jsonl`, with the seven kinds of today. A record whose target is `factory` names no request and stays in the flat file. ADR-0074.

**By hand** (no story).

- **H-0, before the pull request of this request is merged: the tracking board.** It reads the flat record files of `origin/main`; it must read the folders and the flat files. Done when it shows the same figures on a fixture split in two.
- **H-1, the move of this repository, after the merge.** It starts when every checkout has run `fx state sync` on the merge of this request (an older kernel would write the flat files back) and no reviewed pull request waits for its merge (the move ends a kept GO). On a branch from `main`, run `fx state split`, commit and open a pull request that holds only the move. Done when the records check accepts it, `fx status check` on the result of its merge gives the same problems as before, and after `fx state sync` no checkout holds a flat line of a request.

**Forecast.**

| Figure | Value | Source |
|---|---|---|
| Build of 5 stories | 30 USD | 6.0 USD a story, `03-waves.md`, measured on W3 |
| Gates | 4 USD | HYPOTHESIS |
| Gain | the conflicts between two pull requests on the record files disappear | P-46 |
