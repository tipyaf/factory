# ADR-0016 — One PR and one full suite run per request

- Status: Accepted
- Date: 2026-12-06
- Amends: ADR-0007

## Context
Running the full suite on every story was abandoned by the reference framework (time, redundant runs, hung sessions).

## Decision
- Every request (feature, bug, Epic, improvement) has an **integration branch**. Its stories land on it one by one, checked by their own tests and by the stack profile rules on their own diff.
- When all stories have landed, a **script** runs the full suite once, then mutation testing (ADR-0014).
- A failure is assigned to the stories whose files are involved; each gets **one** fix round, then the suite runs again.
- On green, **a single PR** is opened, the project's CI runs, merge is automatic and deployment follows.

## Consequences
- One full suite per deliverable unit; a failure only blocks its own request.
- Merge order between parallel requests is handled by the scheduler (ADR-0024).

## Amendments

- Amendment 2026-12-22 (user decision): the merge is automatic only at autonomy level L4 (20 merged pull requests with no change requested, [ADR-0052](ADR-0052-autonomy-ladder.md)). Below L4 a person merges. W3 builds the merge queue and the automatic merge function, switched off. The project is at L1 on this date.
