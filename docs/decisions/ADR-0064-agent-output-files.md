# ADR-0064 — Structured agent outputs as files under `.fx/`

- Status: Accepted
- Date: 2026-12-07
- Builds on: ADR-0001, ADR-0011, ADR-0017, ADR-0020

## Context
From W1 agents return more than code and tests: a developer disputes a test, a test author rules on it, a reviewer reports findings, a verifier gives a verdict or a diagnosis, an agent asks a blocking question. Scripts must read these outputs deterministically, whatever the engine (ADR-0057), and never trust free text.

## Decision
Accepted by the user at the review of the W1 specs (question 2).
- An agent returns a structured output by writing one YAML file under `.fx/` in its working folder: `dispute.yaml`, `ruling.yaml`, `review.yaml`, `verdict.yaml`, `diagnosis.yaml`, `question.yaml`. Formats are in `docs/bootstrap/02-spec-format.md` (Agent output files).
- `.fx/` is git-ignored. The engine makes only the file the step expects writable. After the run the script reads it, validates it, turns it into a state record, and deletes it.
- An output file that does not validate is treated like a failed gate: one retry with the problems, then the escalation ladder (ADR-0042).

## Consequences
- Playbooks describe the files; the same formats survive the switch to the Runner.
- The content of every structured output ends up in committed state records (ADR-0062).
