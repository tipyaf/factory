# ADR-0063 — Model and effort per agent, in configuration and on run records

- Status: Accepted
- Date: 2026-12-07
- Amends: design section 02 (model tiers), design section 12 (agent overrides)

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
