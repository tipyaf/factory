# ADR-0074 — State records: one folder per request, one reader, and `landed` names its commit

- Status: Proposed (with the specs of REQ-084); the need, P-46, is agreed by the user (2026-12-20)
- Date: 2026-12-30
- Need: REQ-084 (lot 3.8), improvement 6 of the [W2 review](../bootstrap/reviews/W2.md)

## Context
Every request appends to the same eight files of `.factory/state/`, so each merge puts every other open pull request with records in conflict. About 25 places read these files by name. A `landed` record names no commit.

## Decision
1. A record of a request is in `.factory/state/<REQ-n>/<kind>.jsonl`, with the eight kinds of today. A record of target `factory` or `W<n>` (a wave) names no request and stays in the flat file `.factory/state/<kind>.jsonl`. `raw/` does not change. The state folder holds nothing else than the record files, `raw/`, the lock of the questions and names that start with a dot: any other entry and any symbolic link is refused, never read, and no record is written through a link.
2. One module of the kernel reads the records, and one writes them, from a kind and not a path. The records of a kind are first grouped by request: the request of the folder, or the one a flat line names (an answer belongs to the latest question of its id that is not later than it). Inside a request, the flat lines its folder already holds are left out and the others are merged with the folder file, each side keeping its order, the smallest `at` first, the flat line on a tie. The requests are then merged the same way, the lines that name no request first on a tie. So the order inside a request does not depend on where its lines are; the order between requests is not the order of the flat file, so a reader that takes the last records of several requests chooses them by `at`, and a new run id follows the greatest one.
3. The change is made in five stories that each leave the repository working: the reader, the database copy, the git steps, the writers, then the move of the records already written. The move writes every folder file before a line leaves a flat file, replaces each file in one step, and runs where nothing else writes: no lock is added.
4. The state commit of a request takes the records of that request (of both requests for an amendment made on another one) and the records that name no request. A landing also takes, for each other delivered request, the records that neither `main` nor the integration branch has: without this a record written after the last commit of its request would never reach `main`. A request is delivered when every story of its folder on `main`, at least one, has a `landed` record on `main`, and the checkout holds no `landed` record of it that `main` lacks. `fx review keep` never keeps a GO after a join when the reviewed change removes a line from a record file, whether the file stays changed or not (a removal that was reviewed, a scrubbed secret, could otherwise be undone under the GO). With no removed line, it keeps the GO only when each line that the reviewed change added to a record file is in the file of the same path of the new head, at least as often as the change added it; with that, a record file that is no longer changed after the join is accepted, unless its diff shows no line and the change does not remove it. The lines are read, never inferred from the change of the new head: when `main` took a reviewed line and then removed it, an automatic merge can drop it, whether the file stays changed or not.
5. A `landed` record names the commit of its `land(...)` merge. `fx status check` refuses a `landed` record of `main` that names a commit which is not on `main`.
6. The files stay the truth for all of W3 and W4 (ADR-0062, amendments of 2026-12-23 and 2026-12-30). The export of the database stays one file per project and kind; an export per request is decided with the switch, in W5.

## Consequences
- Apart from the records that name no request, two requests not yet delivered no longer append to the same record file. Two branches of one request still do, and two open pull requests can both take the late records of a delivered request: the union by lines stays. When one of the two merges first, a record file can leave the change of the other: the join accepts it when the head holds its reviewed lines (point 4), so this does not end its kept GO.
- The later records of a request that is never delivered stay in the checkout that wrote them.
- The check of point 4 counts lines by their bytes: when a record file already held a line and the reviewed change added the same line again, a head with one of the two copies passes. No distinct line is lost, and `scripts/check-records.sh` refuses a doubled line.
- When two checkouts both write records of one request and commit them to the same branch with no `fx state sync` between, the union of the two can break the order of a side, and the kept GO is refused. No line is lost.
- The records that name no request (`factory`, a wave) keep one shared file, which a state commit of any request takes.
- The check of point 4 looks at the file of the same path only. The move takes lines out of the flat files, so a GO whose change has lines in a flat file ends, also for a correct join, which costs a new review and loses nothing: it is run when no reviewed pull request waits. A checkout with an older kernel would write the flat files back, so the move waits for every checkout to have the new one.
- Question ids are not unique (two `Q-6` exist): an answer is given to the latest question of its id that is not later than it.
- Point 5 needs pull requests merged with a merge commit. A project that squashes would see every record refused; the merge step of the factory makes a merge commit.
- Readers read all the files of a kind: the cost grows with the number of requests, not with the number of lines.

## Rejected
- One merge by `at` over all files: the flat files are not in time order (on 2026-12-30, 1,686 of the 4,072 lines of `steps.jsonl` came after a later one), so a new record of a request could be read before an older one of the same request, and the move could then never prove that the order is kept.
- A folder per story: the question and answer records and the request gates are per request, and a story adds no conflict of its own.
- `merge=union` in `.gitattributes`: it does not keep the lines of `main` first, so the records check fails (P-46).
- Moving the records in the same pull request as the change of the writers: the move would conflict with every open branch before the branches can follow it.
