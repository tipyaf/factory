# ADR-0034 — Updates: versioned core and overrides

- Status: Accepted
- Date: 2026-12-07

## Decision
- Files shipped by the factory form a **versioned core** that the project never modifies.
- Customizations (playbooks, rules, configuration) live in **override files**, by key or by section.
- **Update**: the core is replaced; a script checks that every override still applies; **versioned migration scripts** convert configuration and spec format.
- The result arrives **as a PR** (ADR-0031). The command is **safely re-runnable**, and one can **roll back to the previous version**.

## Consequences
- An override that no longer applies blocks the update with a message saying what to fix, never a silent loss.
- The spec format is versioned from wave 1 (inception guardrail).
