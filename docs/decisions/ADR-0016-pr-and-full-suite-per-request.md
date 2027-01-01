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
- Amendment 2026-12-30 (user decision, answer "Oui, fusionne seul", which confirms the same words of 2026-12-08), for level L1, the level of the project on this date: the act of merging is the person's, and the person has handed it to the orchestrator, the session that steers the build, for a pull request that is in the planned scope, whose review and checks have passed (`scripts/merge.ts` answers `READY`) and where nothing is unusual. The hand-over leaves to the person every pull request for which a security text counts on a human reader: one that adds or changes a database migration ([ADR-0068](ADR-0068-security-baseline.md), 2.3), `box/checks.yaml` or `box/versions.env` ([going-private.md](../install/going-private.md)), and one with a REVIEW or USER item of the [security checklist](../analyses/security-checklist-w3-w5.md) that the specs review has not covered. For these the orchestrator shows the change to the person in plain words, and merges only on their yes to that pull request. A case of the table of [going-private.md](../install/going-private.md), "The exception: what the box does not pass" (workflow files, check scripts, npm or pnpm configuration, `.gitattributes`, a lockfile that leaves the registry, a link that leaves the tree), is not handed over at all, whether or not the box posted a status, and even when it is also one of the cases above: it goes through the steps of "How to merge a case of the table" on that page (a security review before any of its code runs on the Mac, the commands, the record), whatever `scripts/merge.ts` answers, and the person merges it in GitHub's page. Every other pull request is merged by the person, who may take the act back at any time. This is not the automatic merge of L4: no script merges by itself, and the merge function of W3 stays switched off until L4. At L2 and L3 nothing changes: the person reviews the pull request before it is merged ([ADR-0052](ADR-0052-autonomy-ladder.md), rule 6 of [ADR-0067](ADR-0067-kernel-hotfix-lane.md)). Whether the orchestrator then keeps the act of merging is decided at the wave review that confirms L2.
- Amendment 2026-12-31 (user decision, answer "Oui"): a security point that only the user can confirm (a USER item of the [security checklist](../analyses/security-checklist-w3-w5.md)) always waits for their yes before the merge. A specs review that covered the item does not replace this yes, which changes the amendment of 2026-12-30 for these items.
