---
format: 1
id: REQ-097
type: improvement
title: "No legacy, held by the tool"
wave: W3
components: [kernel]
rules: [CODE-001, CODE-002, CODE-004, TST-004, TST-005]
---
## Need
A defect that everybody knows can still enter the main version, and nothing asks for its correction afterwards. A review passes with small defects open; a defect that breaks a rule but no acceptance criterion is a remark that stops nothing; the user or the orchestrator can let a defect pass with one sentence. In the latest reviews of 272 stories, 74 proven defects stayed as remarks (1 high, 21 medium, 52 low), against 487 that were corrected (UN-52).

The user accepted the rule against this on 2026-12-31 (ADR-0079): a known defect enters the main version only as a last resort, with four conditions, an entry in one small file and the yes of the user. Small defects get no entry: they are corrected before the next lot starts. The rule holds for the building of the factory and for every application that the factory builds. Today only people apply it.

## Scope
- One small file per project, five entries at most, whose form, lots and end are checked by the tool
- In the building of a story, a proven defect is corrected even when it breaks no acceptance criterion
- A pull request of a request is refused while a high or a medium defect that its stories could not correct is open without an entry
- In the review of a pull request, nobody lets a high or a medium defect pass without an entry, or without the open pull request that corrects it
- A new lot does not start while a small defect that a review found is open, and a command says which ones are open and closes them on a proof
- The end of a wave is refused with an entry of cause (b) whose lot is closed, with one of cause (c), or with one of cause (a) that was not checked again
- The playbooks of the agents follow the same rule

## Out of scope
- An old defect that someone meets on the way: no record is made of it, so its correction before the next lot stays a rule for people. The approved text refuses a list of small defects.
- The text of the paid review (`review.md`): lot 3.33 changes it and measures it.
- A proof that the user said yes: the entry quotes their words, and every place that shows it says "quoted, not proved". The W5 lot of the sensitive actions (SEC-058) replaces the quote by a proof.
- The release of an application: no release exists before W5. The W5 deployment lot calls the check of S-1, with the one exception of ADR-0079 for the makeshift of an emergency.
- What was already on `main` before the rule: lot 3.32.
- `fx check audit`, which lets a low or a moderate advisory pass: lot 3.32 rules on it.

## Stories
- S-1 — The file of the last resort, and its check
- S-2 — A proven defect of a story is corrected, or holds the pull request
- S-3 — No defect passes a review without an entry, and a command says which ones are open
- S-4 — A new lot does not start while a small defect is open

## Notes
**Items this request cites**: SEC-058, SEC-061, SEC-089, SEC-098, SEC-150

- SEC-058: the yes of the user becomes a sensitive action there; this request only quotes it, and says so.
- SEC-061: the file of the last resort and the paths that a reviewer names are data: closed keys, limited sizes, printed on one line without control characters.
- SEC-089: every proof that is run again runs where proofs run today: the sandbox of the story loop (S-2), the box of `fx review` (S-3).
- SEC-098: S-3 runs again only proofs that a record of `fx review` holds, on the commit of `origin/main`.
- SEC-150 (review item): this list; each item names its place.

No probe: nothing here depends on an outside tool that the kernel does not already use.

**What no script can judge**: that the three other ways really fail, and that the defect is not a security hole, a loss of data or a wrong result shown without a warning. The user judges it with the entry in front of them. The tool refuses only what it can see: a finding of `fx review` whose class says so (S-3).

**Words used.** An *entry* is one item of the file. A *finding* is a defect that a review proved. A *lot* is a lot of the plan; in a project without a plan, a request stands for a lot.

**Order.** S-2 and S-3 follow S-1. S-4 follows S-3. S-3 also follows S-2, and S-3 of REQ-096, which changes the same functions: the request is built after REQ-096 (lot 3.27).

**Forecast.** 4 stories at 6.0 USD (`03-waves.md`, measured on W3): 24 USD. Gates: 6, one refusal counted for every two stories: 7 USD (HYPOTHESIS). In the use of the loop, about 15 % more findings to correct (74 against 487).
