# ADR-0066 — Configurable cost caps per story and per request

- Status: Accepted
- Date: 2026-12-07
- Builds on: ADR-0029, ADR-0063, ADR-0065

## Context
From W1 every story runs several agents, some of them on Opus with effort high (test author, reviewer, verifier; ADR-0063). The W0 demo cost 0.43 USD for a trivial story; a stuck story or a loop of retries could cost far more before a human looks. At the review of the W1 specs (question 9) the user asked for a cap, configurable rather than fixed.

## Decision
- `.factory/project.yaml` may set `cost_caps.story` and `cost_caps.request`, in USD. Each is optional; an absent key means no cap. A request is a lot: one integration branch and one PR (ADR-0016).
- The money spent on a story is the sum of the cost of its run records: the computed cost, or the cost the engine reported when none was computed (as in `fx runs report`). With a subscription this cost is notional (ADR-0065); it is still the measure.
- Before every agent run the kernel compares what the story and its request have spent with the caps. When a cap is reached, the agent does not run: the command stops with `COST_CAP_REACHED`, naming the cap, its value and what was spent. A cap may be passed by at most one run, the one that started below it.
- Reaching a cap is not a defect and needs no override. A human raises the cap in `project.yaml` (a configuration change, in a commit), or stops the story.

## Consequences
- Specified in REQ-014 (lot 1.0b, right after lot 1.0), so every later lot runs under the caps.
- The factory's values are set in `project.yaml` and revised at each wave review with the measured costs.

## Amendments

- Amendment 2026-12-31 (P-62): the build runs of a landed story no longer count against `cost_caps.story` for the verifier of an amendment of its text, since nothing builds it in a loop any more. The cap of the request still holds, and every other run of that story, a fix round after its landing included, is checked as before.
- Amendment 2026-12-30, which records user decisions of 2026-12-19 and 2026-12-26: the person has handed the raise of a cap to the orchestrator, the session that steers the build. The cost is tracked to use fewer tokens; it is never an amount that the person is asked to approve, and a cap only stops a run that loops. The orchestrator raises a cap in `project.yaml` only for a request of the planned scope, after reading why the cost went over, and says it in one line with that cause. A run that loops is not given a higher cap: its cause is corrected, or the story is stopped. This act is not given to the agents that the kernel starts, and the person may take it back at any time. The check before every agent run does not change.
