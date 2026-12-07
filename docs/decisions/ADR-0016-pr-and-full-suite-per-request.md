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
