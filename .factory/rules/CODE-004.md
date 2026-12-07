---
format: 1
id: CODE-004
kind: mandatory
---
Decisions live in pure functions under the component's `business_logic` folders of `.factory/project.yaml` (mutated, ADR-0014): no file system, process, network or clock access there; inputs and outputs are values. Orchestration and I/O live under the component's `io` folders and stay thin. Every decision is proved by unit tests; integration tests prove the wiring (W0 review, finding 1).
