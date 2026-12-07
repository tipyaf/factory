# ADR-0059 — Continuous improvement values

- Status: Accepted
- Date: 2026-12-07
- Amends: ADR-0029

## Decision
- **N = 5**: a lever may move to "apply alone" after 5 validated improvements on that lever.
- **Trial share = 20 %** of comparable runs (ADR-0047).
- **Minimum sample = 20 runs per arm** before concluding.

## Consequences
Values live in the company configuration (`improvement`) and can be changed by a maintainer; each change is logged like any improvement.
