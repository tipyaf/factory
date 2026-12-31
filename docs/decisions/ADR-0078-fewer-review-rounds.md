# ADR-0078 — Fewer review rounds: a correction is read before it is pushed

- Status: Accepted (user, 2026-12-31)
- Date: 2026-12-31
- Need: [UN-51](../bootstrap/04-user-needs.md#user-needs)
- Builds on: UN-37 (every pull request is reviewed), UN-38 (a refused one comes back corrected). ADR-0077 (tests) stays as it is.

## Context
Measured on 2026-12-31 on the records of `fx review`, pull requests 236 to 265:
- 28 pull requests were reviewed; 14 needed three rounds or more, 11 of them four.
- 37 findings that block (high or medium) came in round 2 or later. 26 sit on lines written after round 1, 6 are earlier findings that the correction did not close, and 5 are on lines that round 1 had missed.
- The same theme came back round after round in at least six pull requests, for example the filters of a guard (243) and the removed test (255).
- A round after the first costs 3.58 USD and 9 minutes (medians of 48 rounds), without the time of the new checks.

The cause: a correction closes the example of the reviewer, not the class; nobody but its author and the orchestrator reads it; it goes straight to a paid round.

## Decision
These rules hold at once, as rules that people follow; lot 3.27 makes the tool hold a part of them. No tool refuses a push of unread text, nor a round by hand or by a report on it.

1. **Nothing that blocks is put off.** A high or a medium finding is corrected before the merge, in specs as in code. It never becomes "a point of the build". A finding that is wrong is disputed with evidence; that is not putting it off. There are two exceptions, both of [ADR-0079](ADR-0079-no-legacy.md): the correction is already an open pull request that merges next, and nothing can meet the defect before; or the defect has an entry, the last resort. The orchestrator lets neither through alone. The limits of the first one are [an open question](ADR-0079-no-legacy.md#the-open-question-not-in-force), and it is not used until the user answers; the second one needs the yes of the user.
2. **A fresh reader comes first.** Someone who wrote none of it reads the work before the first round of the review, by `fx review run` or by a report, and each correction before it is pushed: then only the diff of the correction. The reader answers four questions:
   - Is the whole class closed?
   - Is each new sentence true of the code?
   - Does another place now say the opposite?
   - Can each criterion be built, within its budget of tests?

   A high or a medium defect that the reader finds is corrected before the push, and that correction is read too. A low one does not ask for a new reading.
3. **A correction closes the class.** It looks for the defect everywhere it can be, not only at the place that the reviewer cites. The answer to the finding names the class and where it was looked for.
4. **No third patch on one theme.** A theme is the same kind of defect in the same mechanism, in one pull request. It gets two patches at most. When it comes back a second time, so when the reviewer or the fresh reader finds it for the third time, the text or the code is made simpler, the claim is removed, or the approach changes.

The fresh reader gives no verdict and replaces no check: the review of the pull request stays one reviewer, and only its GO counts.

**Measure**: the rounds of each pull request, and the share of the findings that block in round 2 or later and sit on lines written after round 1. A line counts by `git blame` of the first place that the finding cites. A finding of an earlier round that is still open is counted apart. The user is told both after the next pull requests.

## Refused
- **Letting a medium finding of specs pass to the build** (proposed by the orchestrator, refused by the user on 2026-12-31): it creates legacy; it is better to settle it at once.
- **More rounds**: each round brings a new correction, and a correction that nobody read is where most late findings come from.
- **A second paid reviewer beside the first**: 26 of the 37 late findings sit on lines written or rewritten after round 1.

## Consequences
- For a medium finding, this replaces three texts of [03-waves.md](../bootstrap/03-waves.md): the decision on the review of pull requests, ruling R-PR-1, and what lot 3.15 planned. The orchestrator no longer accepts it, in any round. When no round is left, it goes to the user, like a high one.
- The reading adds a step before each push. It is worth it only if rounds go down: the measure says so.
- Not built yet, and until lot 3.27:
  - `fx review` does not know the fresh reader: it starts a round on a head that nobody read.
  - `fx review answer` takes `corrected` without the class, and nothing sees that a theme came back. The orchestrator judges it.
  - `fx review accept` still lets the orchestrator accept a medium finding, and the report of a NO-GO still says that they may. The orchestrator does not do it.
  - The two figures come from scripts outside the repository.
  - The story loop, which builds the projects of the users, does not follow these rules. Lot 3.27 gives it rule 3 only, as a line of the playbook of the agent that corrects a story. No fresh reader reads its fix rounds: by the measure of 2026-12-31, such a reading would cost what it saves (REQ-096, Out of scope).
