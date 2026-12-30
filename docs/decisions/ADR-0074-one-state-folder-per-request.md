# ADR-0074 — State records: one folder per request, one reader, and `landed` names its commit

- Status: Proposed (with the specs of REQ-084); the need, P-46, is agreed by the user (2026-12-20)
- Date: 2026-12-30
- Need: REQ-084 (lot 3.8), improvement 6 of the [W2 review](../bootstrap/reviews/W2.md)

## Context
Every request appends to the same seven files of `.factory/state/`, so each merge puts every other open pull request with records in conflict. About 25 places read these files by name. A `landed` record names no commit.

## Decision
1. A record of a request is in `.factory/state/<REQ-n>/<kind>.jsonl`, with the seven kinds of today. A record of target `factory` names no request and stays in the flat file `.factory/state/<kind>.jsonl`. `raw/` does not change.
2. One module of the kernel reads the records. The records of a kind are the lines of all its files, merged: each file keeps its order, the smallest `at` goes first, on a tie the flat file and then the request numbers; a line that two files hold counts once.
3. The change is made in five stories that each leave the repository working: the reader, the database copy, the git steps, the writers, then the move of the records already written.
4. The state commit of a request takes only the records of that request.
5. A `landed` record names the commit of its `land(...)` merge. `fx status check` refuses a live `landed` record of `main` whose commit is not on `main`.
6. The files stay the truth for all of W3 (ADR-0062, amendment of 2026-12-23). The export of the database stays one file per project and kind; an export per request is decided with the switch in W4.

## Consequences
- Two pull requests of two requests no longer change the same record file. Two branches of one request still do, and the union by lines stays.
- The `factory` records keep one shared file; today there are none.
- Point 5 needs pull requests merged with a merge commit. A project that squashes would see every record refused; the merge step of the factory makes a merge commit.
- Readers read all the files of a kind: the cost grows with the number of requests, not with the number of lines.

## Rejected
- A folder per story: the question and answer records and the request gates are per request, and a story adds no conflict of its own.
- `merge=union` in `.gitattributes`: it does not keep the lines of `main` first, so the records check fails (P-46).
- Moving the records in the same pull request as the change of the writers: the move would conflict with every open branch before the branches can follow it.
