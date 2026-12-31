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

The user accepted the rule against this on 2026-12-31 (ADR-0079): a known defect enters the main version only as a last resort, with four conditions, an entry in one small file and the yes of the user. Small defects are corrected before the next lot starts; one that cannot be corrected yet, for cause (a) or (b), may have an entry, and every other one has none. The rule holds for the building of the factory and for every application that the factory builds. Today only people apply it.

## Scope
- One small file per project, five entries at most, whose form, lots and end are checked by the tool
- In the building of a story, a proven defect is corrected even when it breaks no acceptance criterion
- A pull request of a request is refused while a high or a medium defect that its stories could not correct is open without an entry
- In the review of a pull request, and in the reading before it, nobody lets a high or a medium defect pass without an entry; the entry is still there at the merge
- Merge, then correct: a defect may also pass with the open pull request that corrects it (question 9 of ADR-0079, not answered yet: all of it is in one section and one criterion of S-4)
- A limit or a risk that the user validated by name, in a text written before the review, is a choice and holds nothing; an agent never validates one, and each one that let something pass is shown
- A command says which defects that a review found since 2026-12-31 are open on the main branch, and closes them on a proof; a request that corrects some names them in a key of its own
- A new lot does not start, by its first build, while one of them is open, or while the makeshift solution of an emergency is not corrected
- The end of a wave is refused with an entry of cause (b) whose lot is closed, with one of cause (c), or with one of cause (a) that was not checked again; the merge script sees it before the merge
- The playbooks of the agents follow the same rule

## Out of scope
- An old defect that someone meets on the way: no record is made of it, so its correction before the next lot stays a rule for people. The approved text refuses a list of small defects.
- The text of the paid review (`review.md`): lot 3.33 changes it and measures it.
- A proof that the user said yes: the entry quotes their words, and every place that shows it says "quoted, not proved". The W5 lot of the sensitive actions (SEC-058) replaces the quote by a proof.
- The release of an application: no release exists before W5. The W5 deployment lot reads the file of S-1 and refuses every release, without exception, with an entry of cause (c), or of cause (b) whose lot is closed (user, 2026-12-31: "on ne livre rien de cassé").
- The penetration test of an application: a hole that it confirms stops the release from W5 on, and the owner cannot accept it (user, 2026-12-31). The W5 lot of the test holds it.
- What was written down before 2026-12-31: it does not stop the start of a lot (user, 2026-12-31). Lot 3.32 corrects all of it before the close-out of W3.
- `fx check audit`, which lets a low or a moderate advisory pass: lot 3.32 rules on it.

## Stories
- S-1 — The file of the last resort, and its check
- S-2 — A proven defect of a story is corrected
- S-3 — A finding that its story could not correct holds the pull request
- S-4 — A yes to a defect of a review needs an entry
- S-5 — A command says which defects are open on main, and closes them on a proof
- S-6 — A new lot does not start while a small defect is open

## Notes
**Items this request cites**: SEC-011, SEC-012, SEC-013, SEC-058, SEC-061, SEC-089, SEC-098, SEC-150, SEC-151

- SEC-011, SEC-013: the new texts of the body of a pull request, also of one that is already open, and of the state records go through the search for secrets of today (S-1, S-3; review item).
- SEC-012: the fact `corrects-findings` goes into a prompt with its secrets masked (S-5, AC-6).
- SEC-058: the yes of the user becomes a sensitive action there; this request only quotes it, and says so.
- SEC-061: the file of the last resort and the paths that a reviewer names are data: closed keys, limited sizes, paths that do not leave the project, printed on one line without control characters (S-1, AC-1 and AC-5; S-2, AC-4; S-5, AC-2).
- SEC-089: every proof that is run again runs where proofs run today: the sandbox of the story loop (S-3, whose AC-3 has a proof that the sandbox refuses), the box of `fx review` (S-5; review item).
- SEC-098 (review item): S-5 runs only a proof that a record holds or that the person gives, on a commit of `origin/main` or on a head that was reviewed.
- SEC-150 (review item): this list; each item names its place.
- SEC-151 (review item): the Security part of the reviewer's playbook changes one sentence (S-2) and still asks for each cited item.

No probe: nothing here depends on an outside tool that the kernel does not already use.

**What no script can judge**: that the three other ways really fail, and that the defect is not a security hole, a loss of data or a wrong result shown without a warning. The user judges it with the entry in front of them. The tool refuses only what it can see: an entry for a defect of `fx review` whose class says that it is a security hole or a loss of data (S-4), for a finding of a story whose rule is an item of the security list (S-3), and for a small defect with cause (c). No class says "a wrong result shown without a warning": that one is judged by the user only. Nor can a script tell that a text is a choice that the user validated by name: it checks that the text was there before the defect was found, and that the user makes the decision or the reviewer names it openly.

**Words used.** An *entry* is one item of the file. A *finding* is a defect that a review proved. A *lot* is a lot of the plan; in a project without a plan, a request stands for a lot.

**Order.** S-2 follows S-1, S-3 and S-4 follow S-2 (the words of a choice), S-5 follows S-3 and S-4, and S-6 follows S-5. S-4 and S-5 also need REQ-096, which changes the same functions: the request is built after it (lot 3.27).

**Forecast.** 6 stories at 6.0 USD (`03-waves.md`, measured on W3): 36 USD. Gates: 9, one refusal counted for every two stories: 11 USD (HYPOTHESIS). In the use of the loop, about 15 % more findings to correct (74 against 487).
