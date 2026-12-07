---
format: 1
id: REQ-012
type: feature
title: Verifier, escalation, questions and level check
wave: W1
components: [kernel]
rules: [CODE-002, CODE-003, CODE-004, TST-001, TST-002, TST-004, TST-005]
---
## Need
Three pieces are missing for W1's exit: the third layer of the gate, an independent verifier that judges what a script cannot (ADR-0001); the escalation ladder, so that infrastructure failures are retried and a stopped story carries a diagnosis rather than a bare defect (ADR-0042, design section 02); blocking questions that stop one story and wait for a human answer (ADR-0020); and `fx level check`, which computes the L1 → L2 criterion from records instead of a person counting (ADR-0052, `docs/bootstrap/01-autonomy-ladder.md`). Lot 1.4.

## Scope
- The promotion counter and bypass detection, and `fx level check`.
- Infrastructure failures retried with backoff.
- Verifier diagnosis before a defect.
- Verifier as gate layer 3 on the `specs` gate.
- Blocking questions as records; `fx inbox` and `fx question answer`; answers in the agents' prompts.

## Out of scope
- Verifier arbitration of disputes (the test author arbitrates, REQ-009).
- Fallback models (ADR-0026, W3), reminders and deadlines of questions (W4 inbox).
- Demotion for bugs escaped after merge (`escaped_from` needs bug requests, W2).

## Stories
- S-1 — Promotion counter
- S-2 — The fx level check command
- S-3 — Infrastructure failures are retried
- S-4 — Verifier diagnosis before a defect
- S-5 — Verifier on the specs gate
- S-6 — Blocking questions stop the story
- S-7 — fx inbox and fx question answer
- S-8 — Answers reach the agents

## Notes
Depends on REQ-006 to REQ-011. The verifier is a new agent, `verifier`, with its playbook `packages/kernel/playbooks/verifier.md` (header: stage `build`, tier `frontier`, effort `high`) and its settings in `project.yaml` (`agents.verifier`). Three settings of `project.yaml`, all off when absent so that fixture projects of existing tests keep their agent runs: `story_loop.diagnose` (true: diagnosis before a defect), `gates.verify` (list of stages whose gate runs layer 3), `story_loop.infra_retry_delays_ms` (default `[1000, 4000, 16000]`). New records: `questions.jsonl` under `.factory/state/` with `record: "question"` and `record: "answer"` lines; new defect kinds `infrastructure` and `question`. A human correction, for the counter, is an override record (`fx gate override`, `fx story retry`); answering a question is not one.
