# ADR-0079 — No legacy: a known defect enters the main version only as a last resort

- Status: Accepted (user, 2026-12-31)
- Date: 2026-12-31
- Need: [UN-52](../bootstrap/04-user-needs.md#user-needs)
- Builds on: [ADR-0078](ADR-0078-fewer-review-rounds.md) (nothing that blocks is put off). It goes further: it also covers the small defects, and what the user may let pass. Its two exceptions, a correction that is already an open pull request and an entry, are named in rule 1 of ADR-0078.

## Context
On 2026-12-31 the user refused that a medium finding of specs be left to the build, because that creates legacy. They then asked for a precise definition of the last resort, and accepted it the same day ("ok pour les règles du legacy"). Until then a known defect could stay for many reasons: a `GO` passes with low findings open and nothing asks for their correction afterwards, in a review of a story, a finding that cites only a rule "advises and stops nothing", and a debt row waits for the next change of its file. The [W2 debt register](../bootstrap/reviews/W2-debt.md) still has rows that nobody corrected a wave later.

## Decision
This part holds only what the user approved. What we add to explain it, and what the user has not answered, are in the two parts that follow.

The decision holds for the building of the factory and for every application that the factory builds.

**Legacy** is a defect or a makeshift solution that we know and that enters the main version without its correction. A missing feature, an idea, and a defect that nobody has found are not legacy. To merge and then correct is not legacy when the correction is already an open pull request, merges next, and nothing can meet the defect before.

**Last resort** means these four conditions together:
1. The three other ways were tried, and the entry says why each one fails: correct now; deliver without the faulty part; go back to the previous version.
2. The cause is in this closed list:
   - (a) the correction depends on a third party (a library, a service), named with a link;
   - (b) it needs a piece that is not built yet, named in the plan, and that cannot come earlier;
   - (c) emergency: what is in service is broken, and the makeshift solution stops the damage.
3. It is never a security hole, a loss of data, or a wrong result shown without a warning.
4. The user says yes to that entry, asked in plain words. An agent never decides it alone.

Never a reason: lack of time, cost, the number of review rounds, difficulty, "out of scope", "it was there before", "it is small".

**One small file per project, five entries at most.** An entry says what is wrong, where, its effect for the user, why the three ways fail, the cause (a, b or c), the lot that corrects it, and the date. The pull request that corrects the defect removes the entry.
- Cause (a): checked again at the end of each wave.
- Cause (b): corrected in the lot that brings the piece; that lot cannot close with the entry.
- Cause (c): corrected as the very next work.

**What gets no entry.** A small defect: it is corrected before the next lot starts, grouped with others. An old defect that someone meets on the way: it is corrected before the next lot.

**What the tool refuses**, in the factory and in every project that it builds. A merge: with a known defect left open without an entry; with an entry that lacks a field, has a cause outside the list, names a lot that is unknown or already closed, or has no yes of the user; with a sixth entry. The end of a wave, and the release of an application: with an entry of cause (b) whose lot is closed, or with an entry of cause (c).

## Explanations of ours
These are not the words of the user. They explain the decision, and allow nothing that it refuses.
- **Which defect stops what.** A small defect is a low finding of a review. A small defect, or an old one met on the way, gets no entry, so it cannot be what refuses the merge: it is what the next lot waits for. So a merge is refused with a high or a medium defect of the pull request left open and no entry, and the next lot does not start while a small defect, or an old one met on the way, is not corrected.
- **Merge, then correct.** A defect whose correction is already an open pull request that merges next, and that nothing can meet before, is not legacy by the definition: it does not refuse the merge. The orchestrator does not judge this alone. They accept no high or medium finding, in any round ([ADR-0078](ADR-0078-fewer-review-rounds.md)), so a finding of the review that is still open at the merge needs the yes of the user, and the journal of the review keeps it with its reason (`fx review decide`). If the correction does not merge next, the definition no longer holds and the defect is legacy: before any other merge, it is corrected, or taken out by a return to the previous version, or it gets an entry if the four conditions hold.
- **Other words change nothing.** "Known limit", "follow-up", "advisory", "accepted" or "deferred" does not take a defect out of this rule.
- **When no review round is left**, a finding goes to the user (ADR-0078). They choose between one more round, a delivery without the faulty part, the previous version, and an entry if the four conditions hold. To let it pass with nothing is not one of the choices.
- **The end of a wave.** The definition knows two states for a known defect of the main version: corrected, or in an entry. The close-out of a wave checks that each one is in one of them. A small defect gets no entry, so only its correction counts; question 5 asks about the one that cannot be corrected yet.
- **The lists of accepted findings** (`fx check accepted`, `fx check sast`) are for code that is right as it is, and the reason says why. "Later" is not a reason there.
- **A vulnerable package.** An advisory that reaches our code is a security hole, so it never gets an entry. The exception of `fx check audit`, 30 days at most, is only for an advisory that does not reach our code, and its reason says why. The delays of [ADR-0068](ADR-0068-security-baseline.md) for the review of a security update, 7 days and 48 hours for a critical one, are longest delays, not a permission to wait.

## Questions to the user, not in force
The user has not answered these questions. A proposed answer is ours, and nobody acts on it: until the user answers, the approved words hold.

Questions 1 to 6 would make the rule looser, or settle what it leaves open:
1. **An emergency release.** May the release that puts a makeshift solution in service pass with its own entry of cause (c)? The approved words refuse every release of an application with such an entry. *Proposed: yes, that release only; the next one is refused while the entry is there.*
2. **A limit stated in a threat model.** Is a limit of the design that a threat model states before the build, with what covers it, a choice and not a defect? The approved words do not name this case. *Proposed: yes; a defect found later does not become a choice because it is written down.*
3. **A risk accepted before.** Does a risk that the user accepted by name before 2026-12-31, such as the exception to SEC-091 in the [security checklist](../analyses/security-checklist-w3-w5.md#exceptions), keep that decision? The approved words say nothing about earlier decisions. *Proposed: yes, until it ends or the user changes it.*
4. **The defects written down before 2026-12-31** (the W2 debt register, the proposals). Do they stop the start of a lot? The approved words say that an old defect met on the way is corrected before the next lot; they do not say whether a defect written down earlier counts as met, whether a lot starts with its specs or with its build, nor what happens to a lot already in progress. *Proposed: they do not stop a start, and lot 3.32 corrects them before the close-out of W3; a lot starts with its build; a lot in progress goes on.*
5. **A small defect that cannot be corrected yet**, because its correction depends on a third party or on a piece that is not built. What happens to it? The approved words give it no entry and ask for its correction before the next lot; row D-63 of the [W2 debt register](../bootstrap/reviews/W2-debt.md) is such a case. *No answer is proposed yet.*
6. **Another urgent release during an emergency.** While an entry of cause (c) is there, may a release pass that stops a second outage, closes a security hole or returns to the previous version, and may the makeshift solution of an outage merge when five entries are there? The approved words refuse each of them. *No answer is proposed yet.*

Questions 7 to 9 would make it stricter:

7. **The penetration test of an application.** Does a hole that it confirms stop the release from W5 on, without the owner being able to accept it? The approved words give no entry to a security hole but do not name this test, and the [security study](../bootstrap/05-security-study.md), decided on 2026-12-15, says that the gate only advises in W5 and that the owner may accept a finding. *Proposed: yes to both.*
8. **More fields in an entry.** Does an entry also hold the link of cause (a), and the words of the user's yes with their date? The approved words ask for the link and for the yes, but their list of fields has neither. *Proposed: yes.*
9. **A limit on merge, then correct.** May a security hole, a loss of data or a wrong result shown without a warning enter the main version when its correction is an open pull request that merges next? The approved words exclude these three from the last resort and do not name them here. *No answer is proposed yet.*

## Refused
- **A register without a limit.** The W2 debt register shows where it leads: each row had its decision, and most are still there a wave later. Five entries force a correction.
- **An agent that accepts a defect with a written reason.** A reason can always be written; this is how findings were accepted until now.
- **An entry for a small defect.** It costs more to write, ask and follow than to correct.

## Consequences
This part is ours: it says what the decision changes in what exists.
- **What is already on `main`** gets no entry in bulk: it is corrected, and the close-out of W3 does not pass while a known defect is there without its correction or an entry. Whether it stops the start of a lot before that is question 4. Lot 3.11 only checks this; the corrections are lot 3.32, on which lot 3.11 depends. The rows of the W2 debt register that still hold, and the defects written as proposals in [04-user-needs.md](../bootstrap/04-user-needs.md), are corrected. So are the entries that the lists of accepted findings held at their start without a reason: each is corrected, or gets the reason why the code is right. A text written before this decision that places a known defect in a later lot, wave or request ("joins a lot that already changes its file", "W4 or later", "a place in W4") no longer holds for that defect.
- The register file does not exist yet: there is no entry before the user's yes to it, and lot 3.31 settles its place and its form.
- Only a text until lot 3.31, held by people:
  - `fx review` gives a `GO` with low findings open, as this rule allows, but nothing refuses to start the next lot while one is open; `fx review accept` still accepts a medium or a low one, and `fx review decide` lets a finding or an unread file pass, both without an entry; its review text does not report as findings a risk that the request or a decision "names and accepts", nor what was the same before the change, unless the change exposes it to new input, relies on it or says that it fixes it (lot 3.33 changes these two passes and measures the new text; what stays of the first one depends on the answers to questions 2 and 3; until then both stay, and lot 3.31 does not change them);
  - in the story loop, which builds the projects of the users, only a finding that cites an acceptance criterion of the story, and whose proof fails when it is run again, must be corrected. The others stop nothing: a finding that cites only a rule or the criterion of another story, a finding whose proof runs the mutation tool, and a finding whose proof passes, runs out of time or gives no result, even when it cites a criterion of the story. `fx check debt` lists the first two kinds and not the third;
  - no record says that a low finding was corrected after its merge, or that someone met an old defect;
  - `fx check accepted` asks for no reason for the entries of a list that the base does not have yet, and only gives their number;
  - `fx check audit` lets a low or a moderate advisory pass, without asking whether it reaches our code;
  - no gate, no end of a wave and no release looks for an entry, and the playbooks of the agents do not know this rule.
