# Probe of REQ-083 (2026-12-30, code at 37b98b3a)

What the request touches outside the kernel's code: the file system, git, and processes that run at once. Paths are under `packages/kernel/src/`.

## Measured
| Probe | Result |
|---|---|
| Two processes append records to one file with the kernel's `appendRecord`, 20 each, two runs a size | 4 KB and 80 KB: every line whole; 700 KB: 4 broken lines of 40 in one run; 3 MB: 2 of 40 in one run. The largest real record is 83 KB |
| 2 × 25 `git worktree add`, `prune`, `remove` at once in one repository | no error |
| `git fetch origin` of the main branch twice at once, after it moved | 25 of 50 fail on the lock of the ref |
| Two append-only state files changed on two branches, merged by git | conflict; `fx request sync` repairs it |
| `fx request sync` twice with other pull requests merged in between | no line twice, no line lost |
| `node:sqlite` `BEGIN EXCLUSIVE` on a file, Node 26.14.0 | a second process is refused; the lock is free at once after `SIGKILL` of the holder |
| Two `nextRunId` of the same millisecond | the same id |

## Read in the code
| Where | What two commands at once do |
|---|---|
| `engine/claude-code-run.ts:268-272` | the raw output is written without `wx`: the same id overwrites it |
| `loop/question.ts:36-37` | reads and appends with no lock: two questions take `Q-n` |
| `state/questions-lock.ts` | a killed holder leaves the lock folder for ever |
| `cli/commands/gate.ts:135,234-261`, `loop/need-judge.ts:20,48-50` | every verification uses `.fx/verdict.yaml`: one removes or reads the verdict of the other, so a wrong pass is possible |
| `loop/amend.ts:217-227` | a failed amendment writes the old bytes of `steps.jsonl` and `amendments.jsonl` back |
| `loop/scope.ts:40` (planner, designer, developer) | writes the whole shared `.git/info/exclude` back |
| `loop/inside.ts:213` | removes a file and then creates it: a reader can find none |
| `story/schedule.ts:214` | every stage but build and acceptance runs alone |
| `story/schedule-plan.ts:109-125` | a stage that runs alone can wait for ever while builds keep starting |
| `measure/status.ts:121-141` | a state commit of one request carries the records of another: after its merge, the other is `merged` with no code on `main` |

## Not probed
Two full test suites at once (REQ-086). GitHub's own reading of the state conflict. A network home folder.
