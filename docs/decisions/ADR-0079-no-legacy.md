# ADR-0079 — No legacy: a known defect enters the main version only as a last resort

- Status: Accepted (user, 2026-12-31)
- Date: 2026-12-31
- Need: [UN-52](../bootstrap/04-user-needs.md#user-needs)
- Builds on: [ADR-0078](ADR-0078-fewer-review-rounds.md) (nothing that blocks is put off). It goes further: it also covers the small defects, and what the user may let pass. Its two exceptions, a correction that is already an open pull request and an entry, are named in rule 1 of ADR-0078.

## Context
On 2026-12-31 the user refused that a medium finding of specs be left to the build, because that creates legacy. They then asked for a precise definition of the last resort, and accepted it the same day ("ok pour les règles du legacy"). Until then a known defect could stay for many reasons: a `GO` passes with low findings open and nothing asks for their correction afterwards, in a review of a story, a finding that cites only a rule "advises and stops nothing", and a debt row waits for the next change of its file. The [W2 debt register](../bootstrap/reviews/W2-debt.md) still has rows that nobody corrected a wave later.

## Decision
This part holds only what the user approved: first the definition, then their [answers](#answers-of-the-user-2026-12-31) to the questions that it left. What we add, and the one question that is still open, are in the parts that follow.

The decision holds for the building of the factory and for every application that the factory builds.

**Legacy** is a defect or a makeshift solution that we know and that enters the main version without its correction. A missing feature, an idea, and a defect that nobody has found are not legacy. To merge and then correct is not legacy when the correction is already an open pull request, merges next, and nothing can meet the defect before.

**Last resort** means these four conditions together:
1. The three other ways were tried, and the entry says why each one fails: correct now; deliver without the faulty part; go back to the previous version.
2. The cause is in this closed list:
   - (a) the correction depends on a third party (a library, a service), named with a link;
   - (b) it needs a piece that is not built yet, named in the plan, and that cannot come earlier;
   - (c) emergency: what is in service is broken, and the makeshift solution stops the damage.
3. It is never a security hole, a loss of data, or a wrong result shown without a warning. (One named exception: answer 7 below.)
4. The user says yes to that entry, asked in plain words. An agent never decides it alone.

Never a reason: lack of time, cost, the number of review rounds, difficulty, "out of scope", "it was there before", "it is small".

**One small file per project, five entries at most.** An entry says what is wrong, where, its effect for the user, why the three ways fail, the cause (a, b or c), the lot that corrects it, and the date. The pull request that corrects the defect removes the entry.
- Cause (a): checked again at the end of each wave.
- Cause (b): corrected in the lot that brings the piece; that lot cannot close with the entry.
- Cause (c): corrected as the very next work.

**What gets no entry.** A small defect: it is corrected before the next lot starts, grouped with others. An old defect that someone meets on the way: it is corrected before the next lot. (Answers 3 and 4 below complete this.)

**What the tool refuses**, in the factory and in every project that it builds. A merge: with a known defect left open without an entry; with an entry that lacks a field, has a cause outside the list, names a lot that is unknown or already closed, or has no yes of the user; with a sixth entry. The end of a wave, and the release of an application: with an entry of cause (b) whose lot is closed, or with an entry of cause (c).

### Answers of the user, 2026-12-31
The user answered eight questions in the chat. Their exact words: "On ne livre rien de cassé. 2. Oui 3.oui 4.oui 5.non 6.oui elle bloque la livraison 7.oui 8. Oui". The numbers are those of the chat. Each question came with an advice; a "oui" is a yes to that advice, written here in English.

1. **An emergency loosens nothing.** "On ne livre rien de cassé" (we deliver nothing broken). We had proposed three things, and they are refused: to let the release that carries the makeshift solution of an emergency pass; to let another urgent release pass while an entry of cause (c) is there; to allow a sixth entry in an emergency. The approved words above stay as they are.
2. **What the user validated by name is a choice, not a defect.** "Oui" (yes). The question named risks; that it also covers a limit is our reading (see [Explanations of ours](#explanations-of-ours)). Only by name: a defect found later does not become a choice because it is written down.
3. **The defects written down before 2026-12-31 do not stop the start of a lot.** "oui". All of them are corrected before the close-out of W3 (lot 3.32).
4. **A small defect that cannot be corrected yet may have an entry**, when its correction depends on a third party or on a piece that is not built. "oui". The four conditions hold for it, and so does the limit of five entries.
5. **Merge, then correct.** "non" (no). Our advice is refused, but the answer can be read in two ways, so the question is still open: see [the open question](#the-open-question-not-in-force).
6. **A hole that the penetration test of an application confirms stops the release**, from W5 on, and the owner cannot accept it. "oui elle bloque la livraison" (yes, it blocks the release). This changes the decision of 2026-12-15 in the [security study](../bootstrap/05-security-study.md#6-owner-decisions-2026-12-15).
7. **A session can pass itself off as the user** (the variable `FX_ACTOR`): this defect may have an entry until W4. "oui". It is a named exception to condition 3, for this defect only. [The entry](#the-entry-for-fx_actor) is below.
8. **A security point that only the user can confirm always waits for their yes before the merge.** "Oui". See the amendment of 2026-12-31 of [ADR-0016](ADR-0016-pr-and-full-suite-per-request.md#amendments).

## The entry for FX_ACTOR
The file of the entries does not exist before lot 3.31. Until then this entry is written here, and lot 3.31 moves it into the file. The user said yes to the entry (answer 7); the words of its fields are ours.

- **What is wrong**: a command that records a decision reads who decides from the variable `FX_ACTOR`. The value is declared, not proved. A Claude session that works for the user, such as the orchestrator, can write `FX_ACTOR=user` and act as the user. The run of an agent that the kernel starts cannot: it never receives the variable, the command is refused there, and a run that sets the variable itself is stopped by its sandbox, which denies the write.
- **Where**: `declaredActor` in `packages/kernel/src/gate/override.ts`; the commands are listed in [fx-commands.md](../kernel/fx-commands.md#commands-that-need-a-declared-actor).
- **Effect for the user**: a decision can be recorded as theirs when they did not take it. This includes the two that only the user may take: to let a finding or an unread file pass (`fx review decide`), and to answer a question about the need of a request (`fx question answer`).
- **Why the three ways fail**:
  - correct now: a proof of who decides needs a sign-in, which is not built. A refusal of `user` inside a session would stop a mistake only, because a session sets its own variables;
  - deliver without the faulty part: without the declared name, no record says who decided;
  - go back to the previous version: before REQ-056 the name was optional or not read at all, and the run of an agent received it. That is worse.
- **Cause**: (b). The missing piece is the sign-in, lot 4.6 of the [waves plan](../bootstrap/03-waves.md#lots-of-w4-proposed-2026-12-30). It cannot come earlier: no build of W4 starts before the review of W3 is signed GO.
- **Lot that corrects it**: lot 4.6. The user accepted the entry until W4; the lot is our choice: it brings the sign-in, and its row names this correction. The sign-in alone is not enough: the variable must be refused without its proof, also from a terminal. Lot 4.6 is not in `.factory/plan.yaml` yet: it enters it before lot 3.31 moves this entry.
- **Date**: 2026-12-31.

## Explanations of ours
These are not the words of the user. They explain the decision. Where its words can be read in two ways, the text says which reading we take; nothing else here allows what the decision refuses.
- **Which defect stops what.** The approved words can be read in two ways for a small defect: a merge is refused "with a known defect left open without an entry", and a small defect gets no entry but "is corrected before the next lot starts". Our reading, which the user has not confirmed: a small defect, or an old one met on the way, does not refuse the merge; it is what the build of the next lot waits for. A small defect is a low finding of a review. A merge is refused with a high or a medium defect of the pull request left open and no entry. Two kinds do not hold back the next lot: a small defect that has its entry (answer 4), and a defect written down before 2026-12-31 (answer 3).
- **What an emergency can do** (answer 1). A makeshift solution can merge with its entry, but no release of an application carries it.
- **When a lot starts.** A lot starts with its build, not with its specs, and work in progress goes on.
- **A limit validated by name** (answer 2). A limit that a threat model states is a risk that someone accepts, so it is a choice too once the user validated it by name. The exception to SEC-091 in the [security checklist](../analyses/security-checklist-w3-w5.md#exceptions) is such a risk.
- **Merge, then correct.** A defect whose correction is already an open pull request that merges next, and that nothing can meet before, is not legacy by the definition. The limits of this way are [the open question](#the-open-question-not-in-force), and it is not used until the user answers. The orchestrator does not judge it alone. They accept no high or medium finding, in any round ([ADR-0078](ADR-0078-fewer-review-rounds.md)), so a finding of the review that is still open at the merge goes to the user, and the journal of the review keeps their decision with its reason (`fx review decide`). If the correction does not merge next, the definition no longer holds and the defect is legacy: before any other merge, it is corrected, or taken out by a return to the previous version, or it gets an entry if the four conditions hold.
- **Other words change nothing.** "Known limit", "follow-up", "advisory", "accepted" or "deferred" does not take a defect out of this rule. Only the user's own yes to that limit or that risk, by its name, makes it a choice (answer 2).
- **When no review round is left**, a finding goes to the user (ADR-0078). They choose between one more round, a delivery without the faulty part, the previous version, and an entry if the four conditions hold. To let it pass with nothing is not one of the choices.
- **The end of a wave.** The definition knows two states for a known defect of the main version: corrected, or in an entry. The close-out of a wave checks that each one is in one of them.
- **The lists of accepted findings** (`fx check accepted`, `fx check sast`) are for code that is right as it is, and the reason says why. "Later" is not a reason there.
- **A vulnerable package.** An advisory that reaches our code is a security hole, so it never gets an entry. The exception of `fx check audit`, 30 days at most, is only for an advisory that does not reach our code, and its reason says why. The delays of [ADR-0068](ADR-0068-security-baseline.md) for the review of a security update, 7 days and 48 hours for a critical one, are longest delays, not a permission to wait.

## The open question, not in force
**Merge, then correct.** May a pull request merge with a high or a medium defect that we know, when its correction is already an open pull request that merges next and nothing can meet the defect before? The approved definition says that this is not legacy, and gives no other limit.

Our advice was: never for a security hole, a loss of data, or a wrong result shown without a warning; for the rest, each time with the yes of the user. The user answered "non" on 2026-12-31, so this advice is refused. But the "non" has two opposite readings: never merge this way; or merge this way without these limits. The question was asked again the same day, and it has no answer yet. Until the answer, we do not use this way at all: a high or a medium defect is corrected before the merge, also when its correction is ready elsewhere. This is our working choice, and it is safe with both readings.

## A proposal of ours, not put to the user
**More fields in an entry.** An entry would also hold the link of cause (a), and the words of the user's yes with their date. The approved words ask for the link and for the yes, but their list of fields has neither. The user was not asked, so this is not in force.

## Refused
- **A register without a limit.** The W2 debt register shows where it leads: each row had its decision, and most are still there a wave later. Five entries force a correction.
- **An agent that accepts a defect with a written reason.** A reason can always be written; this is how findings were accepted until now.
- **An entry for a small defect that can be corrected.** It costs more to write, ask and follow than to correct.

## Consequences
This part is ours: it says what the decision changes in what exists.
- **What is already on `main`** gets no entry in bulk: it is corrected, and the close-out of W3 does not pass while a known defect is there without its correction or an entry. It does not stop the start of a lot before that (answer 3). Lot 3.11 only checks this; the corrections are lot 3.32, on which lot 3.11 depends. The rows of the W2 debt register that still hold, and the defects written as proposals in [04-user-needs.md](../bootstrap/04-user-needs.md), are corrected. So are the entries that the lists of accepted findings held at their start without a reason: each is corrected, or gets the reason why the code is right. A text written before this decision that places a known defect in a later lot, wave or request ("joins a lot that already changes its file", "W4 or later", "a place in W4") no longer holds for that defect. `FX_ACTOR` has its entry; a small defect that cannot be corrected yet, such as row D-63 of the W2 debt register, may have one, with the user's yes to it.
- The file of the entries does not exist yet: it is `.factory/legacy.yaml` (REQ-097, lot 3.31). There is no entry before the user's yes to it. The only one today is [the entry for FX_ACTOR](#the-entry-for-fx_actor).
- **The penetration test** (answer 6): the [security study](../bootstrap/05-security-study.md), the [waves plan](../bootstrap/03-waves.md#w5--switch) and the rows UN-19 and P-32 of [04-user-needs.md](../bootstrap/04-user-needs.md) now say that a confirmed hole stops the release from W5 on. The gate itself is not built yet.
- **Held by people also after lot 3.31**: the start of the next lot, the list of the small defects that a merge left open, and the old defects that someone meets. The approved words ask the tool to refuse a merge and the end of a wave, and the tool does that; REQ-097 says why it stops there. The release of an application is refused by the deployment lot of W5.
- Only a text until lot 3.31, held by people:
  - `fx review` gives a `GO` with low findings open, as this rule allows, but nothing refuses to start the next lot while one is open; `fx review accept` still accepts a medium or a low one, and `fx review decide` lets a finding or an unread file pass, both without an entry; its review text does not report as findings a risk that the request or a decision "names and accepts", nor what was the same before the change, unless the change exposes it to new input, relies on it or says that it fixes it (lot 3.33 changes these two passes and measures the new text; of the first one, only what the user validated by name stays, by answer 2; until then both stay, and lot 3.31 does not change them);
  - in the story loop, which builds the projects of the users, only a finding that cites an acceptance criterion of the story, and whose proof fails when it is run again, must be corrected. The others stop nothing: a finding that cites only a rule or the criterion of another story, a finding whose proof runs the mutation tool, and a finding whose proof passes, runs out of time or gives no result, even when it cites a criterion of the story. `fx check debt` lists the first two kinds and not the third;
  - no record says that a low finding was corrected after its merge, or that someone met an old defect;
  - `fx check accepted` asks for no reason for the entries of a list that the base does not have yet, and only gives their number;
  - `fx check audit` lets a low or a moderate advisory pass, without asking whether it reaches our code;
  - no gate, no end of a wave and no release looks for an entry, and the playbooks of the agents do not know this rule.
