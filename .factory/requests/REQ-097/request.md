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
A defect that everybody knows can still enter the main version, and nothing asks for its correction afterwards. A review passes with small defects open; a defect that breaks a rule but no acceptance criterion is a remark that stops nothing; the user or the orchestrator can let a defect pass with one sentence. In the latest reviews of 272 stories, 74 proven defects stayed as remarks (1 high, 21 medium, 52 low), against 487 that were corrected (counted on 2026-12-31 in `.factory/state/steps.jsonl`: the last `review` record of each story, its findings of class `advisory` against those of class `fix`).

The user accepted the rule against this on 2026-12-31 (UN-52, ADR-0079): a known defect enters the main version only as a last resort, with four conditions, an entry in one small file and the yes of the user. The rule holds for the building of the factory and for every application that the factory builds. Today only people apply it.

## Scope
- One small file per project, five entries at most, whose form, lots and end are checked by the tool
- A pull request of a request is refused with an entry that is not valid, has no yes of the user, or names a lot that is unknown or closed
- In the building of a story, a proven defect is corrected even when it breaks no acceptance criterion; a story does not land with one that is open, unless an entry covers it, also when its review is withdrawn, and this entry is still there at the merge
- In the review of a pull request, and in the reading before it, nobody lets a high or a medium defect pass without an entry; the entry is still there at the merge
- A limit or a risk that the user validated by name, in a text that the main branch already holds, is a choice and not a defect; only the user says so. The user said it of a risk; that it also covers a limit is our reading (ADR-0079)
- The end of a wave is refused with an entry of cause (c), with one of cause (a) that was not checked again, or with one of any cause whose lot is closed: at the end of a wave, its lots and those of the waves before are closed. The merge script sees it before the merge
- The playbooks of the agents follow the same rule

## Out of scope
- The start of a lot, and the list of the small defects that a merge left open: people hold them (`orchestrator.md`, section 11). The user decided that a small defect does not stop the merge and is corrected afterwards (ADR-0079, answer 9). To hold the start of a lot too, the tool needs a list, a way to close each line and proofs that still run after the merge: that was specified, and it was larger than all the rest. An old defect met on the way stays with people for the same reason.
- A pull request reviewed by hand, without `fx review`, and open findings when the work moves to another pull request: the tool reads the journal of one pull request, so people hold both (S-3, ADR-0079).
- Merge, then correct: no option exists for it, and the tool refuses such a merge. The user decided it on 2026-12-31: "Non, jamais" (no, never), even when the correction is ready (ADR-0079, answer 5).
- The text of the paid review (`review.md`): lot 3.33 changes it and measures it.
- A proof that the user said yes: the entry quotes their words, and every place that shows it says "quoted, not proved". The W5 lot of the sensitive actions (SEC-058) replaces the quote by a proof.
- The end of a wave in a project that writes no wave review (`docs/bootstrap/reviews/W<n>.md`): nothing there says that a wave ends, so its first refusal is the one of the release.
- The release of an application: no release exists before W5. The W5 deployment lot reads the file of S-1 and refuses every release, without exception, with an entry of cause (c), or of cause (b) whose lot is closed (user, 2026-12-31: "On ne livre rien de cassé").
- The penetration test of an application: a hole that it confirms stops the release from W5 on (user, 2026-12-31). The W5 lot of the test holds it.
- What is already on the main branch: lot 3.32 corrects it before the close-out of W3. The remarks of old story reviews keep their class.
- `fx check audit`, which lets a low or a moderate advisory pass: lot 3.32 rules on it.

## Stories
- S-1 — The file of the last resort, and its check
- S-2 — A story does not land with a proven defect
- S-3 — A yes to a defect of a review needs an entry

## Notes
**Items this request cites**: SEC-011, SEC-013, SEC-058, SEC-061, SEC-089, SEC-150, SEC-151

- SEC-011, SEC-013: the new texts of the body of a pull request and of the state records go through the search for secrets of today (S-1, S-2; review item).
- SEC-058: the yes of the user becomes a sensitive action there; this request only quotes it, and says so.
- SEC-061: the file of the last resort is data: closed keys, limited sizes, paths that do not leave the project, printed on one line without control characters (S-1, AC-1, AC-4 and AC-5).
- SEC-089: every proof that is run again runs in the sandbox of the story loop (S-2; review item).
- SEC-150 (review item): this list; each item names its place.
- SEC-151 (review item): the Security part of the reviewer's playbook changes one sentence (S-2) and still asks for each cited item.

No probe: nothing here depends on an outside tool that the kernel does not already use.

**What no script can judge**: that the three other ways really fail, and that the defect is not a security hole, a loss of data or a wrong result shown without a warning. The user judges it with the entry in front of them. The tool refuses only what it can see: an entry for a defect of `fx review` whose class says that it is a security hole or a loss of data (S-3), and for a finding of a story that cites an item of the security list (S-2). Nor can a script tell that a text is a choice that the user validated by name: it checks that the words are on the main branch, and that the user makes the decision.

**Words used.** An *entry* is one item of the file. A *finding* is a defect that a review proved. A *lot* is a lot of the plan; in a project without a plan, a request stands for a lot.

**Order.** S-1, S-2, S-3, one after the other: they share files. S-3 also needs REQ-096, which changes the same functions: the request is built after it (lot 3.27).

**Forecast.** 3 stories at 6.0 USD (`03-waves.md`, measured on W3): 18 USD. Gates: 4, about 5 USD (HYPOTHESIS). In the use of the loop, about 15 % more findings to correct (74 against 487), and about 8 of these 74 that stop a story for a person.
