# ADR-0063 — Model and effort per agent, in configuration and on run records

- Status: Accepted
- Date: 2026-12-07
- Amends: design section 02 (model tiers), design section 12 (agent overrides)
- Amended: 2026-12-22 (models 5.6; latest model of a family, both below)

## Context
In W0 both agents ran on the Claude Code default model (W0 review, finding 13). Cost, comparability (ADR-0047) and the engine switch (ADR-0057) need the model and the reasoning effort of every run to be chosen by configuration and recorded.

## Decision
Taken by the user at the W0 review (decision 5), completed at the review of the W1 specs for the verifier and the spec writer:
- Each agent has a **model** and an **effort** (`low`, `medium`, `high`, `xhigh`, `max`), set per project in `.factory/project.yaml` under `agents.<agent>`. A playbook header declares the agent's default tier and effort (design section 02); the project setting wins.
- Defaults for the factory in W1:

| Agent | Model | Effort | Why |
|---|---|---|---|
| Test author | Claude Opus 5.5 | medium | A weaker model writing tests from intentions tends to reason from an implementation instead |
| Developer | Claude Sonnet 5.5 | medium | Writing code against protected tests; Opus only for hard adapters, by configuration |
| Reviewer (bug hunting) | Claude Opus 5.5 | high | Judgment: tries to break the code |
| Architect | Claude Opus 5.5 | high | Judgment: structural choices, tier frontier (design section 02); added with REQ-030 |
| Planner | Claude Sonnet 5.5 | high | Splits a request into stories, tier standard (design section 02); effort above the developer's because every later stage inherits the split; added with REQ-031 |
| Verifier (gate layer 3, diagnosis) | Claude Opus 5.5 | high | Judgment, independent of the agent it checks; decided at the review of the W1 specs |
| Spec writer | Claude Sonnet 5.5 | medium | Writes specs in an interactive session in W1; decided at the review of the W1 specs |
| Designer | Claude Opus 5.5 | medium | Domain and product judgment, tier frontier (design section 02), but at most six turns, each corrected by the person who answers it, and the verifier at high judges the dossier; added with REQ-032 |
| Mechanical reruns of a gate or check | Claude Haiku 5.5 | low | No judgment; none exists in W1, as gates are scripts |

- The headless engine passes them as `--model` and `--effort`. Every run record keeps the **requested** model and effort next to the models the engine reports having used.

## Consequences
- Changing a model is a configuration change, measured before and after (ADR-0029).
- Tier-to-model mapping per company (design section 12) arrives with the core (W3); until then the project names models directly.

## Amendment 2026-12-22 — models 5.6
Decided by the user in chat on 2026-12-22: move the models to version 5.6. Only the model version changes; efforts, cache TTL and tiers stay. The table above is the W1 record.

| Agent | Model | Effort |
|---|---|---|
| Test author | Claude Opus 5.6 | medium |
| Developer | Claude Sonnet 5.6 | medium |
| Reviewer (bug hunting) | Claude Opus 5.6 | high |
| Architect | Claude Opus 5.6 | high |
| Planner | Claude Sonnet 5.6 | high |
| Verifier (gate layer 3, diagnosis) | Claude Opus 5.6 | high |
| Spec writer | Claude Sonnet 5.6 | medium |
| Designer | Claude Opus 5.6 | medium |

- List prices equal the 5.5 ones (`.factory/pricing/2026-12.yaml`, page read 2026-12-22).
- Until 2027-01-01 the pinned Claude Code was 2.1.307, which does not know the 5.6 names. Effort, thinking and cache control are the same as for 5.5, but it sends `max_tokens` 32 000 instead of 128 000 and assumes a 200 000 token window instead of 1 000 000. Both limits are accepted until the pin moves (another lot, see the next line): on 1 019 recorded 5.5 runs, 5 had a context peak over 167 000 tokens and the largest visible message was about 10 000 tokens.
- Since 2027-01-01 (lot 3.32) the pin is 2.1.358, which knows them. Measured with the kernel's own call against a local server: `max_tokens` 128 000 and a window of 1 000 000 tokens for `claude-opus-5-6`, the same effort, thinking and context management as before.

## Amendment 2026-12-22 — latest model of a family (REQ-052)
The factory asks for `<family>@latest` (`opus@latest`, `sonnet@latest`) instead of a version. Efforts, cache TTL and tiers stay. The tables above are history.

- The version is resolved from the pricing table of the run's date (`.factory/pricing/`): the family's highest version there.
- A change of model is now a change of that table, not of `.factory/project.yaml`.
- The before and after measure of ADR-0029 is read from the runs' `requested_model`.
