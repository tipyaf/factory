# ADR-0020 — Question framework after design

- Status: Accepted
- Date: 2026-12-06
- Builds on: ADR-0017

## Decision
- **Blocking**: a contradiction, or a gap that changes an AC, a mandatory rule or a validated mockup. The **story stops** with a named defect, **the others continue**. The question reaches the user's inbox with what is blocked and a recommended answer.
- No automatic decision on timeout for a blocking question: **reminders** only.
- **Non-blocking**: a detail with no effect on an AC, covered by a rule or a convention. The recommended answer is applied, traced under "decided without you" with the rule that justifies it, and **contestable until merge**. A dispute before merge reopens the story; after merge, it becomes a new request.
- **Resumption**: the answer is written to the design dossier, the gate is replayed, the story resumes from the git state.

## Consequences
- Classification is done by a script from what the question touches (AC, rule, mockup), not by the agent alone.
- Reminder delays and frequency: configurable per project.
