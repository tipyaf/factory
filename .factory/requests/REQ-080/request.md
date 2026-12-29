---
format: 1
id: REQ-080
type: feature
title: "Remove what the factory leaves behind, and nothing that is kept nowhere else"
wave: W3
components: [kernel]
rules: [CODE-002, CODE-004, TST-001, TST-004, TST-005]
---
## Need
UN-9, UN-10, UN-12 and P-2 of `docs/bootstrap/04-user-needs.md`. The person who runs the factory cleans by hand, or not at all. Seen on 2026-12-29:

- **Branches stay.** A landed story keeps its branch, and a merged request its integration branch: 91 local story branches in this repository (`git branch --list 'fx/REQ-*/S-*'`, UN-10).
- **Checkouts stay.** 35 checkouts of this project in one temporary folder, 0.6 to 4.2 GB each. Deleting one by hand loses, with no warning, what it alone holds: uncommitted files, commits on no remote branch, stashes, and its raw outputs, which ruling R-A2-7 (`docs/bootstrap/03-waves.md`) says are copied first (UN-10, UN-9).
- **Session files that no stage reads.** Every agent run makes Claude Code write a session file in the home folder of the person: 348 folders, 891 MB (UN-10, UN-9, P-2).
- **A coordination log that only grows.** 1,979 lines, 716 KB, rotated by hand (UN-12).

## Scope
- `fx clean` lists, and with `--apply` removes, the worktrees, story branches and integration branches whose work the remote main branch holds
- `fx clean checkout` lists, and with `--apply` removes, one checkout that holds nothing kept nowhere else, after its raw outputs are copied and compared
- An agent run keeps no engine session on disk
- `fx clean log` moves the old entries of an append-only log to an archive, and loses no byte

## Out of scope
- Temporary folders that a SIGKILL leaves: 892 KB in 42 folders. A signal is REQ-079/S-6.
- The session files already written: Claude Code removes them after its own delay.
- The state records under `.factory/state/`: audit data, never removed (P-14). Their form is lot 3.8.
- The age rule of the raw outputs in a checkout: 30 days, unchanged (SEC-135).
- Test folders that the test suite of this repository leaves.
- Telling an open item of a log from a closed one. It needs typed events (P-4): a free-text line has no fact to compute it from. This part of UN-12 stays open.
- A front-matter consumer and expiry on each generated file (P-2). The table in `## Notes` declares them for each kind of file.
- Scheduling a cleanup. A person, or the orchestrator, runs it, so the "on its own" of UN-10 stays open.

## Stories
- S-1 — What a merged request left is listed, then removed
- S-2 — A checkout goes only when nothing is kept there alone
- S-3 — An agent run keeps no engine session
- S-4 — A log keeps its recent entries, and the rest is archived

## Notes
**Items this request cites**: SEC-061, SEC-089, SEC-135.

Probe: probe.md

- SEC-061: S-2 reads the project file and the live files of another checkout through their schemas.
- SEC-089: S-3 adds one argument to the engine call and changes none of its settings.
- SEC-135: S-2 copies raw outputs into a `0700` folder, copies none that is older than 30 days, and removes there those that become older.

**Rules of the whole request.** What may go is computed by the program from git, the file system and the process table. No record and no agent declares it. A doubt keeps the thing and says why. Every path is compared by its real path. Every git call on a listed worktree or a named checkout runs with `--no-optional-locks` and turns off hooks, `core.fsmonitor` and the lfs filters, as `story/worktree-git.ts` does. Without `--apply` nothing is written or removed. `--apply` is refused inside an agent run.

**The kinds of files and their end** (P-2):

| Kind | Who reads it | Its end |
|---|---|---|
| Story worktree | the story loop | landing or restart; else `fx clean` |
| Story and integration branch | the story loop, the request check | `fx clean` |
| Raw output of a run | a person, a defect diagnosis | 30 days; copied before its checkout goes |
| Engine session file | nobody | not written (S-3) |
| Coordination log | the sessions | `fx clean log` |

**No file of the state is read** by this request, so lot 3.8 can change their form.

**Other requests.** `docs/kernel/fx-commands.md` is also changed by REQ-078 and REQ-079: each story adds its own section. `src/story/adopt.ts`, which S-1 imports `landedMerge` from and does not change, is changed by REQ-078. No file that S-1 to S-4 predict is predicted by REQ-076. REQ-078 and REQ-079 predict no other file of this request.

**Order.** S-1, then S-2 and S-4, which extend its command. S-3 alone.
