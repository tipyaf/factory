# ADR-0079 — No legacy: a known defect enters the main version only as a last resort

- Status: Accepted (user, 2026-12-31)
- Date: 2026-12-31
- Need: [UN-52](../bootstrap/04-user-needs.md#user-needs)
- Builds on: [ADR-0078](ADR-0078-fewer-review-rounds.md) (nothing that blocks is put off). It goes further: it also covers the small defects, and what the user may let pass. Its two exceptions, a correction that is already an open pull request and an entry, are named in rule 1 of ADR-0078.

## Context
On 2026-12-31 the user refused that a medium finding of specs be left to the build, because that creates legacy. They then asked for a precise definition of the last resort, and accepted it the same day ("ok pour les règles du legacy"). Until then a known defect could stay for many reasons: a `GO` passes with low findings open and nothing asks for their correction afterwards, in a review of a story, a finding that cites only a rule "advises and stops nothing", and a debt row waits for the next change of its file. The [W2 debt register](../bootstrap/reviews/W2-debt.md) still has rows that nobody corrected a wave later.

## Decision
It holds for the building of the factory and for every application that the factory builds.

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

**One small file per project, five entries at most.** An entry says what is wrong, where, its effect for the user, why the three ways fail, the cause (a, b or c), the lot that corrects it, and the date; for cause (a) the link; and the yes of the user, their words with the date. The pull request that corrects the defect removes the entry.
- Cause (a): checked again at the end of each wave.
- Cause (b): corrected in the lot that brings the piece; that lot cannot close with the entry.
- Cause (c): corrected as the very next work.

**What gets no entry.** A small defect, so a low finding of a review, does not stop the merge: it is corrected before the next lot starts, grouped with others. So is an old defect that someone meets on the way. The next lot is any lot whose build has not started: the work in progress goes on.

**What is refused.** A merge: with a high or a medium defect of the pull request left open and no entry, unless its correction is already an open pull request that merges next and nothing can meet the defect before; with an entry that lacks a field, has a cause outside the list, names a lot that is unknown or closed, or has no yes of the user; with a sixth entry. The start of the next lot: while a small defect, or an old one met on the way, is not corrected. The end of a wave, and the release of an application: with an entry of cause (b) whose lot is closed, or with an entry of cause (c). One release is let through with an entry of cause (c): the one that puts the makeshift solution of that same entry in service to stop the damage. The next release is refused while that entry is there.

## Refused
- **A register without a limit.** The W2 debt register shows where it leads: each row had its decision, and most are still there a wave later. Five entries force a correction.
- **An agent that accepts a defect with a written reason.** A reason can always be written; this is how findings were accepted until now.
- **An entry for a small defect.** It costs more to write, ask and follow than to correct.

## Consequences
- **Other words change nothing.** "Known limit", "follow-up", "advisory", "accepted" or "deferred" does not take a defect out of this rule. A limit of the design that a threat model states before the build, with what covers it, is a choice and not a defect; a defect found later does not become one because it is written down. A risk that the user accepted by name before this decision, such as the one of SEC-091 in the [security checklist](../analyses/security-checklist-w3-w5.md), keeps that decision until they change it.
- **When no review round is left**, a finding goes to the user (ADR-0078). They choose between one more round, a delivery without the faulty part, the previous version, and an entry if the four conditions hold. To let it pass with nothing is no longer a choice.
- **The lists of accepted findings** (`fx check accepted`, `fx check sast`) are for code that is right as it is, and the reason says why. "Later" is not a reason there.
- **A vulnerable package.** The exception of `fx check audit`, 30 days at most, is only for an advisory that does not reach our code, and its reason says why. The 7 days of [ADR-0068](ADR-0068-security-baseline.md) for an advisory that does are a longest delay, not a permission to wait.
- **The penetration test** of an application stays advisory in W5 for its raw reports. A hole that is confirmed is a known defect: it stops the release from W5 on, and the owner cannot accept it. This amends the [security study](../bootstrap/05-security-study.md), wherever it says that the gate only advises before W6 or that the owner may accept a finding.
- **What is already on `main`** gets no entry in bulk, and does not stop the start of a lot when it was written down before this decision; the close-out of W3 does not pass while one is there without its correction or an entry. Lot 3.11 only checks this; the corrections are lot 3.32, on which lot 3.11 depends. The rows of the W2 debt register that still hold, and the defects written as proposals in [04-user-needs.md](../bootstrap/04-user-needs.md), are corrected. So are the entries that the lists of accepted findings held at their start without a reason: each is corrected, or gets the reason why the code is right. A text written before this decision that places a known defect in a later lot, wave or request ("joins a lot that already changes its file", "W4 or later", "a place in W4") no longer holds for that defect.
- The register file is `.factory/legacy.yaml` (REQ-097, lot 3.31). It does not exist yet: there is no entry before the user's yes to it.
- **The yes is quoted, not proved.** The entry holds the words of the user and their date, written by the orchestrator, and each place that shows it says so. The W5 lot of the sensitive actions replaces the quote by a proof, the passkey step-up of SEC-058; the sign-in of W4 does not, because it is on the machine where the agents run.
- Only a text until lot 3.31, held by people:
  - `fx review` gives a `GO` with low findings open, as this rule allows, but nothing refuses to start the next lot while one is open; `fx review accept` still accepts a medium or a low one, and `fx review decide` lets a finding or an unread file pass, both without an entry; its review text does not report as findings a risk that a decision "names and accepts" nor what was the same before the change (lot 3.33 removes these two passes and measures the new text; until then they stay, and lot 3.31 does not change them);
  - in the story loop, which builds the projects of the users, a finding that cites no acceptance criterion is a remark that stops nothing (`fx check debt` lists them);
  - no record says that a low finding was corrected after its merge, or that someone met an old defect;
  - `fx check audit` lets a low or a moderate advisory pass, without asking whether it reaches our code;
  - no gate, no end of a wave and no release looks for an entry, and the playbooks of the agents do not know this rule.
