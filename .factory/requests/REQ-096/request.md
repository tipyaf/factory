---
format: 1
id: REQ-096
type: improvement
title: "A fresh reader before each paid review, held by the tool"
wave: W3
components: [kernel]
rules: [CODE-001, CODE-002, CODE-004, TST-004]
---
## Need
A review of a pull request costs about 4 USD and 10 minutes for each round, and half of the pull requests need three rounds or more. Most of the serious defects that come late sit on lines that a correction wrote: nobody read the correction before it went to the next paid round (UN-51).

The user accepted rules against this on 2026-12-31 (ADR-0078): a fresh reader reads the work before the first round and each correction before it is pushed; a correction closes the whole class of the defect; a theme that comes back again and again is not patched a third time; no defect that blocks is put off. Today only people apply them. A person who forgets one starts a paid round for nothing, and nothing says so.

## Scope
- A command that has a fresh reader read a branch, the whole change the first time and then only what changed since
- A paid review that does not start on a commit that nobody read, or that has an open high or medium defect of a reader
- Answers that name the class of a defect and where it was looked for, and a theme that comes back, counted by the tool
- The orchestrator can no longer accept a medium finding, and an author can leave one only when the reviewer could not judge it or the user accepted it
- The same rule on the class for the agent that corrects a story, as one line of its playbook
- The figures that say whether the rules lower the number of rounds

## Out of scope
- A reading of each fix round of a story. Measured on 2026-12-31: of the 11 medium findings that `fx review` made on the seven pull requests with such rounds, none sits on a line that a fix round wrote. For the older rounds there is only an estimate by one reader, by hand: about 10 of 66 fixes look wrong. The readings would cost what they save. The figures of S-4 say later if this was wrong.
- The text and the form of the paid review: they do not change, so a measure of this version of the review stays valid.
- A second verdict. The reader gives none: only the GO of the review counts.
- The review by hand (`prepare`, `check`): neither its rounds nor its answers ask for a reading.
- `fx review gate`: a merge asks for the GO of the review, not for the reading.

## Stories
- S-1 — A fresh reader reads a branch
- S-2 — A paid review starts only on a commit that was read
- S-3 — An answer names the class, and a theme that comes back is seen
- S-4 — The figures of the reviews come from one command

## Notes
**Items this request cites**: SEC-011, SEC-061, SEC-089, SEC-098, SEC-150

- SEC-011: the log of the reader stays in the folder of the records, outside the repository, with the rights that `fx review run` gives to its logs. The command prints no log (S-1 AC-1).
- SEC-061: the form that the reader writes is checked against its schema and its size is limited; a wrong one is no reading (S-1 AC-6). Its texts are printed on one line, without control characters, as those of the review (S-1 AC-1).
- SEC-089: the session of the reader has the sandbox and the closed tools of the session of `fx review run`: the same function builds its arguments (S-1 AC-1).
- SEC-098: a name that is no local branch of the clone is refused (S-1 AC-7), and the paid review refuses a pull request of another repository, as today. Nothing of the change is installed or run by the kernel: a review item (S-1, Notes).
- SEC-150 (review item): this list; each item names its place.

No probe: the reader is started by the code that `fx review run` uses, with the same tools, box and arguments; it has reviewed 28 pull requests. `git blame` was tried by hand on the 37 late findings of the measure.

**Measured on 2026-12-31** (records of `fx review`, pull requests 236 to 265). Round 1: 4.27 USD, 13 minutes; a later round: 3.58 USD, 9 minutes (medians). Three readings by hand: 0.5 to 0.7 USD with Sonnet, 1.0 to 1.5 USD with Opus, 2 to 7 minutes. Aim: a reading costs less than a third of a paid round and takes less time. S-4 shows both figures.

**Order.** S-2 and S-3 follow S-1; S-3 also follows S-2; S-4 follows S-1. REQ-085 (its specs are on `main`, it is not built) changes files of `fx review` too: `review-join.ts`, `review-box.ts`, `review-pull.ts` and `review-run.ts`. The two are not built at the same time.

**The merge queue of REQ-085** starts `fx review run` by itself. On a head that nobody read it gets `REVIEW_NOT_READ`, and the pull request `waits` for a person, by its row of a review that ended with no record. The queue starts no reading: a defect needs an author. A head with nothing left to read and no high or medium defect open, by the rules of S-2, is not held, nor is an automatic join of `main` on it. One case has to be read again, and `waits` too: some heads after several joins with no reading between them (S-1, Notes).

**When it lands.** A pull request in review at that moment gets one reading of its whole change before its next round.

**Forecast.** 4 stories at 6.0 USD (`03-waves.md`, measured on W3): 24 USD. Gates: 5, 6 USD (HYPOTHESIS).
